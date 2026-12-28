-- ============================================================================
-- Phase 3b — RFQ engine: chosen suppliers, deadlines, quote revisions,
--            landed-cost comparison with spec checks  (ADDITIVE)
-- Undo: supabase/rollback/phase3b_undo.sql
-- ============================================================================

ALTER TABLE public.seller_quotes
  ADD COLUMN IF NOT EXISTS freight_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (freight_amount >= 0),
  ADD COLUMN IF NOT EXISTS revision_no int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS revision_requested_note text,
  ADD COLUMN IF NOT EXISTS revision_requested_at timestamptz;

CREATE TABLE IF NOT EXISTS public.seller_quote_revisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id     uuid NOT NULL REFERENCES public.seller_quotes(id) ON DELETE CASCADE,
  revision_no  int NOT NULL,
  total_amount numeric(14,2),
  tax_amount   numeric(14,2),
  grand_total  numeric(14,2),
  freight_amount numeric(14,2),
  payment_terms text,
  delivery_terms text,
  items        jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quote_id, revision_no)
);
ALTER TABLE public.seller_quote_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parties read revisions" ON public.seller_quote_revisions;
CREATE POLICY "parties read revisions" ON public.seller_quote_revisions FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.seller_quotes q JOIN public.rfqs r ON r.id = q.rfq_id
                 WHERE q.id = quote_id AND (q.seller_id = auth.uid() OR r.buyer_id = auth.uid()
                   OR (r.organisation_id IS NOT NULL AND public.has_permission(r.organisation_id, 'quotes.compare'))
                   OR public.is_platform_admin())));
GRANT SELECT ON public.seller_quote_revisions TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.seller_quote_revisions FROM anon, authenticated;

-- ----------------------------------------------------- helper: who may run an RFQ
CREATE OR REPLACE FUNCTION public.can_manage_rfq(p_rfq uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM rfqs r WHERE r.id = p_rfq AND (
           r.buyer_id = auth.uid() OR public.is_platform_admin()
           OR (r.organisation_id IS NOT NULL AND public.has_permission(r.organisation_id, 'rfq.create'))));
$$;

-- ------------------------------------------------------------- deadline guard
-- Suppliers can't submit or change a quote after the RFQ deadline.
CREATE OR REPLACE FUNCTION public.guard_quote_deadline()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_exp timestamptz; v_status text;
BEGIN
  IF public.is_privileged_context() OR public.is_platform_admin() THEN RETURN NEW; END IF;
  SELECT expires_at, status INTO v_exp, v_status FROM rfqs WHERE id = NEW.rfq_id;
  IF NEW.status IN ('submitted','revised')
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.grand_total IS DISTINCT FROM NEW.grand_total
          OR OLD.freight_amount IS DISTINCT FROM NEW.freight_amount) THEN
    IF v_exp IS NOT NULL AND v_exp < now() THEN
      RAISE EXCEPTION 'The deadline for this RFQ has passed' USING ERRCODE = 'check_violation';
    END IF;
    IF v_status IN ('closed','cancelled','converted') THEN
      RAISE EXCEPTION 'This RFQ is no longer taking quotes' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- buyers' revision request is cleared when the supplier resubmits
  IF TG_OP = 'UPDATE' AND NEW.status = 'submitted' AND OLD.status IS DISTINCT FROM 'submitted' THEN
    NEW.revision_requested_note := NULL; NEW.revision_requested_at := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_guard_quote_deadline ON public.seller_quotes;
CREATE TRIGGER trg_guard_quote_deadline BEFORE INSERT OR UPDATE ON public.seller_quotes
  FOR EACH ROW EXECUTE FUNCTION public.guard_quote_deadline();

-- ------------------------------------------------------------ buyer: deadline
CREATE OR REPLACE FUNCTION public.set_rfq_deadline(p_rfq uuid, p_deadline timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_manage_rfq(p_rfq) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_deadline IS NOT NULL AND p_deadline < now() THEN RAISE EXCEPTION 'Choose a time in the future'; END IF;
  UPDATE rfqs SET expires_at = p_deadline, updated_at = now() WHERE id = p_rfq;
  INSERT INTO rfq_audit_log(rfq_id, action, actor_id, actor_type, details)
  VALUES (p_rfq, 'deadline_set', auth.uid(), 'buyer', jsonb_build_object('deadline', p_deadline));
END $$;

-- ----------------------------------------------- buyer: find & invite suppliers
CREATE OR REPLACE FUNCTION public.search_suppliers(p_query text DEFAULT NULL, p_rfq uuid DEFAULT NULL)
RETURNS TABLE (id uuid, name text, city text, gst_verified boolean, rating numeric, reviews bigint,
               categories text[], already_invited boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, coalesce(o.name, c.name), o.city, coalesce(c.gst_verified, false),
         (SELECT round(avg(r.rating)::numeric, 1) FROM seller_reviews r WHERE r.seller_id = c.id),
         (SELECT count(*) FROM seller_reviews r WHERE r.seller_id = c.id),
         ARRAY(SELECT DISTINCT sc.category_slug FROM seller_categories sc WHERE sc.seller_id = c.id LIMIT 6),
         p_rfq IS NOT NULL AND EXISTS (SELECT 1 FROM rfq_seller_invitations i WHERE i.rfq_id = p_rfq AND i.seller_id = c.id)
  FROM companies c LEFT JOIN organisations o ON o.id = c.id
  WHERE c.status = 'active' AND (c.role = 'seller' OR c.is_vendor)
    AND (p_query IS NULL OR btrim(p_query) = '' OR coalesce(o.name, c.name) ILIKE '%' || p_query || '%')
  ORDER BY coalesce(c.gst_verified, false) DESC, coalesce(o.name, c.name)
  LIMIT 50;
$$;

CREATE OR REPLACE FUNCTION public.invite_suppliers(p_rfq uuid, p_sellers uuid[])
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  IF NOT public.can_manage_rfq(p_rfq) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM rfqs WHERE id = p_rfq AND status IN ('closed','cancelled','converted')) THEN
    RAISE EXCEPTION 'This RFQ is closed';
  END IF;
  INSERT INTO rfq_seller_invitations(rfq_id, seller_id, status, routing_method, invited_at)
  SELECT p_rfq, c.id, 'pending', 'buyer_selected', now()
  FROM companies c
  WHERE c.id = ANY(p_sellers) AND c.status = 'active' AND (c.role = 'seller' OR c.is_vendor)
    AND NOT EXISTS (SELECT 1 FROM rfq_seller_invitations i WHERE i.rfq_id = p_rfq AND i.seller_id = c.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE rfqs SET sellers_invited = (SELECT count(*) FROM rfq_seller_invitations WHERE rfq_id = p_rfq),
         status = CASE WHEN status IN ('draft','admin_review') THEN 'open' ELSE status END, updated_at = now()
   WHERE id = p_rfq;
  INSERT INTO rfq_audit_log(rfq_id, action, actor_id, actor_type, details)
  VALUES (p_rfq, 'suppliers_invited', auth.uid(), 'buyer', jsonb_build_object('count', n));
  RETURN n;
END $$;

-- --------------------------------------------- revisions: request / reopen
CREATE OR REPLACE FUNCTION public.request_quote_revision(p_quote uuid, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q record;
BEGIN
  SELECT * INTO q FROM seller_quotes WHERE id = p_quote;
  IF q.id IS NULL OR NOT public.can_manage_rfq(q.rfq_id) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(btrim(p_note),'') = '' THEN RAISE EXCEPTION 'Tell the supplier what to change'; END IF;
  IF q.status NOT IN ('submitted','revised') THEN RAISE EXCEPTION 'Only submitted quotes can be sent back for revision'; END IF;
  UPDATE seller_quotes SET revision_requested_note = btrim(p_note), revision_requested_at = now() WHERE id = p_quote;
  INSERT INTO notifications(user_id, title, message, type)
  VALUES (q.seller_id, 'Revision requested', 'The buyer asked you to revise your quote: ' || btrim(p_note), 'rfq');
  INSERT INTO rfq_audit_log(rfq_id, action, actor_id, actor_type, details)
  VALUES (q.rfq_id, 'revision_requested', auth.uid(), 'buyer', jsonb_build_object('quote_id', p_quote, 'note', p_note));
END $$;

-- Supplier reopens their submitted quote to change it; the current version is kept.
CREATE OR REPLACE FUNCTION public.reopen_quote(p_quote uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q record; r record;
BEGIN
  SELECT * INTO q FROM seller_quotes WHERE id = p_quote FOR UPDATE;
  IF q.id IS NULL OR q.seller_id <> auth.uid() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF q.status NOT IN ('submitted','revised') THEN RAISE EXCEPTION 'This quote can''t be revised now'; END IF;
  SELECT expires_at, status INTO r FROM rfqs WHERE id = q.rfq_id;
  IF r.expires_at IS NOT NULL AND r.expires_at < now() THEN RAISE EXCEPTION 'The deadline for this RFQ has passed'; END IF;
  IF r.status IN ('closed','cancelled','converted') THEN RAISE EXCEPTION 'This RFQ is no longer taking quotes'; END IF;
  IF EXISTS (SELECT 1 FROM purchase_order_items i JOIN purchase_orders p ON p.id = i.po_id
             WHERE i.quote_id = p_quote AND p.status IN ('pending_approval','approved','issued')) THEN
    RAISE EXCEPTION 'Part of this quote is already on a purchase order';
  END IF;

  INSERT INTO seller_quote_revisions(quote_id, revision_no, total_amount, tax_amount, grand_total, freight_amount,
                                     payment_terms, delivery_terms, items)
  VALUES (q.id, q.revision_no, q.total_amount, q.tax_amount, q.grand_total, q.freight_amount, q.payment_terms, q.delivery_terms,
          coalesce((SELECT jsonb_agg(to_jsonb(i) - 'created_at') FROM seller_quote_items i WHERE i.quote_id = q.id), '[]'::jsonb))
  ON CONFLICT (quote_id, revision_no) DO NOTHING;

  UPDATE seller_quotes SET status = 'draft', revision_no = revision_no + 1, updated_at = now() WHERE id = p_quote;
  INSERT INTO rfq_audit_log(rfq_id, action, actor_id, actor_type, details)
  VALUES (q.rfq_id, 'quote_reopened', auth.uid(), 'seller', jsonb_build_object('quote_id', p_quote, 'revision', q.revision_no + 1));
  RETURN q.revision_no + 1;
END $$;

-- ---------------------------------------------------- landed-cost comparison
-- One row per (RFQ line × quote). Freight is spread over a quote's lines by
-- value. spec_issues lists comparable specs where the offered product
-- differs from the requested one.
CREATE OR REPLACE FUNCTION public.compare_quotes(p_rfq uuid)
RETURNS TABLE (
  rfq_item_id uuid, line_number int, description text, quantity numeric, unit text, requested_product uuid,
  quote_id uuid, quote_item_id uuid, seller_id uuid, seller_name text, revision_no int,
  offered_product uuid, offered_desc text, quoted_quantity numeric, unit_price numeric, line_value numeric,
  tax_amount numeric, freight_share numeric, landed_total numeric, landed_unit numeric,
  lead_time_days int, warranty_months int, payment_terms text, compatibility text, available boolean,
  short_quantity boolean, spec_issues jsonb, quote_expired boolean, item_status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.can_manage_rfq(p_rfq)
          OR EXISTS (SELECT 1 FROM rfqs r WHERE r.id = p_rfq AND r.organisation_id IS NOT NULL
                     AND public.has_permission(r.organisation_id, 'quotes.compare'))) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH q AS (
    SELECT sq.*, coalesce(nullif((SELECT sum(x.total_price) FROM seller_quote_items x WHERE x.quote_id = sq.id AND coalesce(x.is_available, true)), 0), 1) AS quote_value
    FROM seller_quotes sq
    WHERE sq.rfq_id = p_rfq AND sq.status IN ('submitted','revised','partially_accepted','accepted')
  )
  SELECT ri.id, ri.line_number, ri.description, ri.quantity::numeric, ri.unit, ri.matched_product_id,
         q.id, qi.id, q.seller_id, coalesce(o.name, c.name), q.revision_no,
         qi.product_id, nullif(concat_ws(' ', qi.brand, qi.model_number, qi.quoted_part_number), ''),
         qi.quoted_quantity::numeric, qi.unit_price, qi.total_price - coalesce(qi.tax_amount, 0),
         coalesce(qi.tax_amount, 0),
         round(q.freight_amount * qi.total_price / q.quote_value, 2),
         round(qi.total_price + q.freight_amount * qi.total_price / q.quote_value, 2),
         round((qi.total_price + q.freight_amount * qi.total_price / q.quote_value) / nullif(qi.quoted_quantity, 0), 2),
         qi.lead_time_days, qi.warranty_months, q.payment_terms,
         coalesce(qi.compatibility_type::text, CASE WHEN qi.exact_match THEN 'exact' END),
         coalesce(qi.is_available, true),
         qi.quoted_quantity < ri.quantity,
         CASE WHEN ri.matched_product_id IS NOT NULL AND qi.product_id IS NOT NULL AND qi.product_id <> ri.matched_product_id THEN
           (SELECT coalesce(jsonb_agg(jsonb_build_object('spec', a.label, 'unit', a.unit,
                     'required', coalesce(req.value_text, req.value_number::text, req.value_boolean::text, array_to_string(req.value_list, ', ')),
                     'offered',  coalesce(off.value_text, off.value_number::text, off.value_boolean::text, array_to_string(off.value_list, ', '))) ORDER BY a.label), '[]'::jsonb)
            FROM product_attribute_values req
            JOIN attribute_definitions a ON a.id = req.attribute_id
            JOIN products rp ON rp.id = ri.matched_product_id
            JOIN category_attributes ca ON ca.attribute_id = a.id AND ca.is_comparable
                 AND ca.category_id IN (SELECT id FROM catalog_categories WHERE id = rp.catalog_category_id
                                        UNION SELECT parent_id FROM catalog_categories WHERE id = rp.catalog_category_id)
            LEFT JOIN product_attribute_values off ON off.product_id = qi.product_id AND off.attribute_id = req.attribute_id
            WHERE req.product_id = ri.matched_product_id
              AND (off.product_id IS NULL
                   OR coalesce(req.value_number::text, lower(btrim(req.value_text)), req.value_boolean::text, array_to_string(req.value_list, ','))
                      IS DISTINCT FROM
                      coalesce(off.value_number::text, lower(btrim(off.value_text)), off.value_boolean::text, array_to_string(off.value_list, ','))))
         ELSE '[]'::jsonb END,
         q.expires_at IS NOT NULL AND q.expires_at < now(),
         qi.status
  FROM rfq_items ri
  JOIN seller_quote_items qi ON qi.rfq_item_id = ri.id
  JOIN q ON q.id = qi.quote_id
  JOIN companies c ON c.id = q.seller_id
  LEFT JOIN organisations o ON o.id = q.seller_id
  WHERE ri.rfq_id = p_rfq
  ORDER BY ri.line_number NULLS LAST, ri.created_at, 20;
END $$;

-- Quote-level summary for the comparison header
CREATE OR REPLACE FUNCTION public.compare_quote_totals(p_rfq uuid)
RETURNS TABLE (quote_id uuid, seller_id uuid, seller_name text, quote_number text, revision_no int, lines_quoted bigint,
               goods_total numeric, tax_total numeric, freight numeric, landed_total numeric, payment_terms text,
               delivery_terms text, max_lead_days int, expires_at timestamptz, status text, revision_requested boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.can_manage_rfq(p_rfq)
          OR EXISTS (SELECT 1 FROM rfqs r WHERE r.id = p_rfq AND r.organisation_id IS NOT NULL
                     AND public.has_permission(r.organisation_id, 'quotes.compare'))) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT sq.id, sq.seller_id, coalesce(o.name, c.name), sq.quote_number, sq.revision_no,
         (SELECT count(*) FROM seller_quote_items i WHERE i.quote_id = sq.id AND coalesce(i.is_available, true)),
         (SELECT coalesce(sum(i.total_price - coalesce(i.tax_amount,0)),0) FROM seller_quote_items i WHERE i.quote_id = sq.id AND coalesce(i.is_available, true)),
         (SELECT coalesce(sum(coalesce(i.tax_amount,0)),0) FROM seller_quote_items i WHERE i.quote_id = sq.id AND coalesce(i.is_available, true)),
         sq.freight_amount,
         (SELECT coalesce(sum(i.total_price),0) FROM seller_quote_items i WHERE i.quote_id = sq.id AND coalesce(i.is_available, true)) + sq.freight_amount,
         sq.payment_terms, sq.delivery_terms,
         (SELECT max(i.lead_time_days) FROM seller_quote_items i WHERE i.quote_id = sq.id),
         sq.expires_at, sq.status, sq.revision_requested_at IS NOT NULL
  FROM seller_quotes sq JOIN companies c ON c.id = sq.seller_id LEFT JOIN organisations o ON o.id = sq.seller_id
  WHERE sq.rfq_id = p_rfq AND sq.status IN ('submitted','revised','partially_accepted','accepted')
  ORDER BY 10;
END $$;

-- Freight now counts towards the PO total when quotes are accepted
CREATE OR REPLACE FUNCTION public.po_freight_for(p_quote_item_ids uuid[])
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(round(q.freight_amount * x.share, 2)), 0)
  FROM (SELECT qi.quote_id, sum(qi.total_price) / nullif((SELECT sum(y.total_price) FROM seller_quote_items y
                                                         WHERE y.quote_id = qi.quote_id AND coalesce(y.is_available,true)), 0) AS share
        FROM seller_quote_items qi WHERE qi.id = ANY(p_quote_item_ids) GROUP BY qi.quote_id) x
  JOIN seller_quotes q ON q.id = x.quote_id;
$$;

ALTER TABLE public.purchase_orders ADD COLUMN IF NOT EXISTS freight_amount numeric(14,2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public._issue_po(p_po uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po record; v_order uuid; v_sellers int; r record; v_so uuid; v_buyer uuid;
BEGIN
  SELECT * INTO po FROM purchase_orders WHERE id = p_po FOR UPDATE;
  IF po.status NOT IN ('approved') THEN RAISE EXCEPTION 'PO % is not approved', po.po_number; END IF;

  -- quotes must still be open and unexpired
  IF EXISTS (SELECT 1 FROM purchase_order_items i JOIN seller_quotes q ON q.id = i.quote_id
             WHERE i.po_id = p_po AND (q.status NOT IN ('submitted','revised','partially_accepted')
                                       OR (q.expires_at IS NOT NULL AND q.expires_at < now()))) THEN
    RAISE EXCEPTION 'A supplier''s quote on PO % has expired or changed. Ask them to revise it, then raise a new PO.', po.po_number;
  END IF;

  v_buyer := coalesce((SELECT buyer_id FROM rfqs WHERE id = po.rfq_id), po.created_by);
  SELECT count(DISTINCT seller_id) INTO v_sellers FROM purchase_order_items WHERE po_id = p_po;

  INSERT INTO orders (buyer_id, rfq_id, total_amount, status, payment_status, is_multi_seller, notes)
  VALUES (v_buyer, po.rfq_id, po.total_amount, 'pending', 'pending', v_sellers > 1,
          'PO ' || po.po_number || coalesce(' — ' || po.notes, ''))
  RETURNING id INTO v_order;

  FOR r IN SELECT seller_id, min(quote_id::text)::uuid AS quote_id, sum(total_price) AS total, sum(tax_amount) AS tax,
                  public.po_freight_for(array_agg(quote_item_id)) AS freight
           FROM purchase_order_items WHERE po_id = p_po GROUP BY seller_id LOOP
    -- freight is part of the supplier's order total (and of what the buyer pays)
    INSERT INTO seller_orders (order_id, seller_id, rfq_id, quote_id, status, subtotal, tax_amount, total_amount)
    VALUES (v_order, r.seller_id, po.rfq_id, r.quote_id, 'pending', r.total - r.tax + r.freight, r.tax, r.total + r.freight)
    RETURNING id INTO v_so;
    INSERT INTO order_items (order_id, seller_order_id, product_id, quantity, unit_price, total_price)
    SELECT v_order, v_so, product_id, quantity, unit_price, total_price
      FROM purchase_order_items WHERE po_id = p_po AND seller_id = r.seller_id;
  END LOOP;

  UPDATE seller_quote_items SET status = 'accepted'
   WHERE id IN (SELECT quote_item_id FROM purchase_order_items WHERE po_id = p_po);
  -- whole quote accepted only when every item on it is; otherwise it stays open for the rest
  UPDATE seller_quotes q SET status = CASE
           WHEN NOT EXISTS (SELECT 1 FROM seller_quote_items x WHERE x.quote_id = q.id AND coalesce(x.status,'') <> 'accepted')
           THEN 'accepted' ELSE 'partially_accepted' END
   WHERE q.id IN (SELECT DISTINCT quote_id FROM purchase_order_items WHERE po_id = p_po);
  IF po.rfq_id IS NOT NULL THEN UPDATE rfqs SET status = 'converted' WHERE id = po.rfq_id; END IF;

  UPDATE purchase_orders SET status = 'issued', order_id = v_order, issued_at = now(), updated_at = now() WHERE id = p_po;
  PERFORM org_log(po.organisation_id, 'po.issued', po.po_number, jsonb_build_object('order_id', v_order, 'total', po.total_amount));
  RETURN v_order;
END $$;
REVOKE ALL ON FUNCTION public._issue_po(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.raise_po(p_rfq_id uuid, p_quote_item_ids uuid[], p_notes text DEFAULT NULL,
                                           p_required_by date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rfq record; v_org uuid; v_limit numeric; v_po uuid; v_no text; v_total numeric; v_tax numeric;
        v_status text; v_order uuid; v_project uuid; v_site uuid; v_n int; v_freight numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO rfq FROM rfqs WHERE id = p_rfq_id;
  IF rfq.id IS NULL THEN RAISE EXCEPTION 'RFQ not found'; END IF;
  v_org := coalesce(rfq.organisation_id, (SELECT id FROM organisations WHERE id = rfq.buyer_id));
  IF NOT (rfq.buyer_id = auth.uid() OR public.is_platform_admin()
          OR (v_org IS NOT NULL AND public.has_permission(v_org, 'orders.place'))) THEN
    RAISE EXCEPTION 'RFQ not found';
  END IF;
  IF v_org IS NULL THEN RAISE EXCEPTION 'This RFQ isn''t linked to a company'; END IF;
  v_n := coalesce(array_length(p_quote_item_ids, 1), 0);
  IF v_n = 0 THEN RAISE EXCEPTION 'Select at least one quoted item'; END IF;

  IF (SELECT count(*) FROM seller_quote_items qi JOIN seller_quotes q ON q.id = qi.quote_id
      WHERE qi.id = ANY(p_quote_item_ids) AND q.rfq_id = p_rfq_id
        AND q.status IN ('submitted','revised','partially_accepted')
        AND coalesce(qi.status,'') NOT IN ('accepted','rejected')
        AND (q.expires_at IS NULL OR q.expires_at >= now())) <> v_n THEN
    RAISE EXCEPTION 'Some quoted items are invalid, expired or belong to another RFQ';
  END IF;
  IF EXISTS (SELECT 1 FROM purchase_order_items i JOIN purchase_orders p ON p.id = i.po_id
             WHERE i.quote_item_id = ANY(p_quote_item_ids) AND p.status IN ('pending_approval','approved','issued')) THEN
    RAISE EXCEPTION 'Some of these items are already on a purchase order';
  END IF;

  SELECT sum(qi.total_price), sum(coalesce(qi.tax_amount,0)) INTO v_total, v_tax
    FROM seller_quote_items qi WHERE qi.id = ANY(p_quote_item_ids);
  v_freight := public.po_freight_for(p_quote_item_ids);
  v_total := v_total + v_freight;
  SELECT id, site_id INTO v_project, v_site FROM projects WHERE rfq_id = p_rfq_id LIMIT 1;
  SELECT po_approval_limit INTO v_limit FROM organisations WHERE id = v_org;
  v_status := CASE WHEN v_limit IS NOT NULL AND v_total > v_limit THEN 'pending_approval' ELSE 'approved' END;
  v_no := 'PO-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('po_number_seq')::text, 5, '0');

  INSERT INTO purchase_orders(po_number, organisation_id, rfq_id, project_id, site_id, created_by, status,
                              subtotal, tax_amount, freight_amount, total_amount, approval_limit, notes, required_by)
  VALUES (v_no, v_org, p_rfq_id, v_project, v_site, auth.uid(), v_status,
          v_total - v_tax - v_freight, v_tax, v_freight, v_total, v_limit, nullif(btrim(p_notes),''), p_required_by)
  RETURNING id INTO v_po;

  INSERT INTO purchase_order_items(po_id, quote_item_id, quote_id, seller_id, product_id, description, quantity,
                                   unit_price, tax_amount, total_price)
  SELECT v_po, qi.id, qi.quote_id, q.seller_id, qi.product_id,
         nullif(concat_ws(' ', qi.brand, qi.model_number, qi.quoted_part_number), ''),
         qi.quoted_quantity, qi.unit_price, coalesce(qi.tax_amount,0), qi.total_price
  FROM seller_quote_items qi JOIN seller_quotes q ON q.id = qi.quote_id
  WHERE qi.id = ANY(p_quote_item_ids);

  PERFORM org_log(v_org, 'po.raised', v_no, jsonb_build_object('total', v_total, 'status', v_status));
  IF v_status = 'approved' THEN v_order := public._issue_po(v_po); END IF;

  RETURN jsonb_build_object('po_id', v_po, 'po_number', v_no, 'status', CASE WHEN v_order IS NULL THEN v_status ELSE 'issued' END,
                            'order_id', v_order, 'total', v_total, 'limit', v_limit);
END $$;


GRANT EXECUTE ON FUNCTION public.can_manage_rfq(uuid), public.set_rfq_deadline(uuid, timestamptz),
      public.search_suppliers(text, uuid), public.invite_suppliers(uuid, uuid[]), public.request_quote_revision(uuid, text),
      public.reopen_quote(uuid), public.compare_quotes(uuid), public.compare_quote_totals(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.po_freight_for(uuid[]) FROM PUBLIC, anon, authenticated;
