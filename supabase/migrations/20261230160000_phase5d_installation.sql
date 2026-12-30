-- ============================================================================
-- Phase 5d — Installation booking  (ADDITIVE)
--   Buyer books installation for items of an order → supplier schedules it with
--   an installer and fee → installer's work is marked done → buyer signs off
--   (or reports a problem, which sends it back to the supplier).
-- Undo: supabase/rollback/phase5d_undo.sql
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.installation_number_seq;

CREATE TABLE IF NOT EXISTS public.installation_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_number       text NOT NULL UNIQUE,
  order_id         uuid NOT NULL REFERENCES public.orders(id),
  seller_order_id  uuid NOT NULL REFERENCES public.seller_orders(id),
  buyer_id         uuid NOT NULL,
  seller_id        uuid NOT NULL,
  order_item_ids   uuid[] NOT NULL,
  status           text NOT NULL DEFAULT 'requested'
                   CHECK (status IN ('requested','scheduled','completed','issue','signed_off','cancelled')),
  preferred_date   date NOT NULL,
  preferred_slot   text NOT NULL CHECK (preferred_slot IN ('morning','afternoon','evening')),
  site_address     text NOT NULL,
  site_contact     text NOT NULL,
  site_phone       text NOT NULL,
  buyer_note       text,
  scheduled_date   date,
  scheduled_slot   text CHECK (scheduled_slot IS NULL OR scheduled_slot IN ('morning','afternoon','evening')),
  installer_name   text,
  installer_phone  text,
  fee              numeric(14,2) CHECK (fee IS NULL OR fee >= 0),
  seller_note      text,
  work_report      text,
  rating           int CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  buyer_feedback   text,
  scheduled_at timestamptz, completed_at timestamptz, signed_off_at timestamptz,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS installation_jobs_seller_idx ON public.installation_jobs(seller_id, status, preferred_date);
CREATE INDEX IF NOT EXISTS installation_jobs_so_idx ON public.installation_jobs(seller_order_id);

ALTER TABLE public.installation_jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parties read installations" ON public.installation_jobs;
CREATE POLICY "parties read installations" ON public.installation_jobs FOR SELECT
  USING (public.is_party_to_seller_order(seller_order_id));
REVOKE ALL ON public.installation_jobs FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.installation_jobs FROM authenticated;
GRANT SELECT ON public.installation_jobs TO authenticated;

-- ------------------------------------------------------------ buyer: book
CREATE OR REPLACE FUNCTION public.request_installation(p_seller_order uuid, p_items uuid[], p_date date, p_slot text,
                                                       p_address text, p_contact text, p_phone text, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE so record; v_id uuid; v_items uuid[];
BEGIN
  IF NOT public.is_party_to_seller_order(p_seller_order, 'buyer') THEN
    RAISE EXCEPTION 'Only the buyer can book installation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.*, o.buyer_id INTO so FROM seller_orders s JOIN orders o ON o.id = s.order_id WHERE s.id = p_seller_order;
  IF so.status NOT IN ('accepted','processing','shipped','delivered') THEN
    RAISE EXCEPTION 'You can book installation once the supplier has accepted the order';
  END IF;
  SELECT array_agg(id) INTO v_items FROM order_items WHERE seller_order_id = p_seller_order AND id = ANY(p_items);
  IF v_items IS NULL OR cardinality(v_items) <> cardinality(ARRAY(SELECT DISTINCT unnest(p_items))) THEN
    RAISE EXCEPTION 'Choose items from this order';
  END IF;
  IF EXISTS (SELECT 1 FROM installation_jobs j WHERE j.seller_order_id = p_seller_order
             AND j.status NOT IN ('cancelled') AND j.order_item_ids && v_items) THEN
    RAISE EXCEPTION 'Installation is already booked for one of these items';
  END IF;
  IF p_date IS NULL OR p_date <= current_date THEN RAISE EXCEPTION 'Choose a date from tomorrow onwards'; END IF;
  IF p_date > current_date + 90 THEN RAISE EXCEPTION 'Choose a date within the next 90 days'; END IF;
  IF p_slot NOT IN ('morning','afternoon','evening') THEN RAISE EXCEPTION 'Choose a time slot'; END IF;
  IF length(btrim(coalesce(p_address,''))) < 10 THEN RAISE EXCEPTION 'Enter the full site address'; END IF;
  IF coalesce(btrim(p_contact),'') = '' THEN RAISE EXCEPTION 'Enter who will be at the site'; END IF;
  IF regexp_replace(coalesce(p_phone,''), '\D', '', 'g') !~ '^(91)?[6-9]\d{9}$' THEN RAISE EXCEPTION 'Enter a 10-digit mobile number'; END IF;

  INSERT INTO installation_jobs(job_number, order_id, seller_order_id, buyer_id, seller_id, order_item_ids,
                                preferred_date, preferred_slot, site_address, site_contact, site_phone, buyer_note, created_by)
  VALUES ('INS-' || to_char(now(),'YYYY') || '-' || lpad(nextval('installation_number_seq')::text, 5, '0'),
          so.order_id, p_seller_order, so.buyer_id, so.seller_id, v_items, p_date, p_slot,
          btrim(p_address), btrim(p_contact), btrim(p_phone), nullif(btrim(p_note),''), auth.uid())
  RETURNING id INTO v_id;

  INSERT INTO notifications(user_id, title, message, type)
  VALUES (so.seller_id, 'Installation requested',
          format('A buyer wants installation on %s (%s). Schedule it under Installations.', to_char(p_date,'DD Mon YYYY'), p_slot),
          'installation');
  RETURN v_id;
END $$;

-- ---------------------------------------------------- every other step
-- p_action: schedule | complete (supplier) · sign_off | report_issue | cancel (buyer)
CREATE OR REPLACE FUNCTION public.update_installation(p_id uuid, p_action text, p jsonb DEFAULT '{}'::jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE j record; is_seller boolean; is_buyer boolean; v_to uuid; v_msg text; v_new text;
        v_date date; v_rating int;
BEGIN
  SELECT * INTO j FROM installation_jobs WHERE id = p_id FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'Installation not found'; END IF;
  is_seller := j.seller_id = auth.uid() OR public.is_platform_admin();
  is_buyer  := public.is_party_to_seller_order(j.seller_order_id, 'buyer') AND j.seller_id <> auth.uid();

  IF p_action = 'schedule' AND is_seller AND j.status IN ('requested','scheduled','issue') THEN
    v_date := (p->>'date')::date;
    IF v_date IS NULL OR v_date < current_date THEN RAISE EXCEPTION 'Choose a date from today onwards'; END IF;
    IF coalesce(p->>'slot','') NOT IN ('morning','afternoon','evening') THEN RAISE EXCEPTION 'Choose a time slot'; END IF;
    IF coalesce(btrim(p->>'installer_name'),'') = '' THEN RAISE EXCEPTION 'Enter the installer''s name'; END IF;
    IF regexp_replace(coalesce(p->>'installer_phone',''), '\D', '', 'g') !~ '^(91)?[6-9]\d{9}$' THEN
      RAISE EXCEPTION 'Enter the installer''s 10-digit mobile number';
    END IF;
    IF nullif(p->>'fee','') IS NOT NULL AND (p->>'fee') !~ '^\d+(\.\d+)?$' THEN RAISE EXCEPTION 'Fee must be a number'; END IF;
    v_new := 'scheduled';
    UPDATE installation_jobs SET status = v_new, scheduled_date = v_date, scheduled_slot = p->>'slot',
           installer_name = btrim(p->>'installer_name'), installer_phone = btrim(p->>'installer_phone'),
           fee = CASE WHEN p ? 'fee' THEN nullif(p->>'fee','')::numeric ELSE fee END, seller_note = coalesce(nullif(btrim(p->>'note'),''), seller_note),
           scheduled_at = now(), updated_at = now() WHERE id = p_id;
    v_to := j.buyer_id;
    v_msg := format('Installation %s is booked for %s (%s). Installer: %s, %s.%s', j.job_number, to_char(v_date,'DD Mon YYYY'),
                    p->>'slot', btrim(p->>'installer_name'), btrim(p->>'installer_phone'),
                    CASE WHEN nullif(p->>'fee','') IS NOT NULL THEN ' Fee: ₹' || (p->>'fee') || '.' ELSE '' END);
  ELSIF p_action = 'complete' AND is_seller AND j.status = 'scheduled' THEN
    IF coalesce(btrim(p->>'report'),'') = '' THEN RAISE EXCEPTION 'Describe the work done'; END IF;
    v_new := 'completed';
    UPDATE installation_jobs SET status = v_new, work_report = btrim(p->>'report'), completed_at = now(), updated_at = now()
     WHERE id = p_id;
    v_to := j.buyer_id;
    v_msg := format('Installation %s is marked done. Please check the work and sign off.', j.job_number);
  ELSIF p_action = 'sign_off' AND is_buyer AND j.status = 'completed' THEN
    v_rating := nullif(p->>'rating','')::int;
    IF v_rating IS NULL OR v_rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Give a rating from 1 to 5'; END IF;
    v_new := 'signed_off';
    UPDATE installation_jobs SET status = v_new, rating = v_rating, buyer_feedback = nullif(btrim(p->>'comment'),''),
           signed_off_at = now(), updated_at = now() WHERE id = p_id;
    v_to := j.seller_id;
    v_msg := format('The buyer signed off installation %s (%s/5).', j.job_number, v_rating);
  ELSIF p_action = 'report_issue' AND is_buyer AND j.status = 'completed' THEN
    IF coalesce(btrim(p->>'comment'),'') = '' THEN RAISE EXCEPTION 'Describe what still needs fixing'; END IF;
    v_new := 'issue';
    UPDATE installation_jobs SET status = v_new, buyer_feedback = btrim(p->>'comment'), updated_at = now() WHERE id = p_id;
    v_to := j.seller_id;
    v_msg := format('The buyer reported a problem with installation %s: %s', j.job_number, btrim(p->>'comment'));
  ELSIF p_action = 'cancel' AND is_buyer AND j.status IN ('requested','scheduled') THEN
    v_new := 'cancelled';
    UPDATE installation_jobs SET status = v_new, updated_at = now() WHERE id = p_id;
    v_to := j.seller_id;
    v_msg := format('The buyer cancelled installation %s.', j.job_number);
  ELSIF NOT (is_seller OR is_buyer) THEN
    RAISE EXCEPTION 'Not your installation' USING ERRCODE = 'insufficient_privilege';
  ELSE
    RAISE EXCEPTION 'This installation is % — that step isn''t possible now', j.status;
  END IF;

  INSERT INTO notifications(user_id, title, message, type) VALUES (v_to, 'Installation update', v_msg, 'installation');
  RETURN v_new;
END $$;

REVOKE ALL ON FUNCTION public.request_installation(uuid, uuid[], date, text, text, text, text, text),
       public.update_installation(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_installation(uuid, uuid[], date, text, text, text, text, text),
      public.update_installation(uuid, text, jsonb) TO authenticated;
