-- ============================================================================
-- Phase 6b + 6c — Warranty registration and service requests  (ADDITIVE)
--   6b: suppliers state a warranty period per product/offer; buyers register
--       delivered items (with serial numbers) and see expiry dates.
--   6c: buyers raise service requests (in or out of warranty); the supplier
--       schedules a visit, resolves it, and the buyer closes or reopens it.
-- Undo: supabase/rollback/phase6bc_undo.sql
-- ============================================================================

ALTER TABLE public.products        ADD COLUMN IF NOT EXISTS warranty_months int CHECK (warranty_months IS NULL OR warranty_months BETWEEN 0 AND 240);
ALTER TABLE public.supplier_offers ADD COLUMN IF NOT EXISTS warranty_months int CHECK (warranty_months IS NULL OR warranty_months BETWEEN 0 AND 240);

CREATE SEQUENCE IF NOT EXISTS public.warranty_number_seq;
CREATE SEQUENCE IF NOT EXISTS public.service_number_seq;

CREATE TABLE IF NOT EXISTS public.warranties (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warranty_number text NOT NULL UNIQUE,
  buyer_id        uuid NOT NULL,
  seller_id       uuid NOT NULL,
  order_item_id   uuid NOT NULL REFERENCES public.order_items(id),
  seller_order_id uuid NOT NULL REFERENCES public.seller_orders(id),
  product_id      uuid NOT NULL REFERENCES public.products(id),
  serial_number   text,
  starts_on       date NOT NULL,
  months          int NOT NULL CHECK (months BETWEEN 1 AND 240),
  expires_on      date NOT NULL,
  months_source   text NOT NULL CHECK (months_source IN ('supplier','buyer')),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason     text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS warranties_buyer_idx ON public.warranties(buyer_id, expires_on);
CREATE INDEX IF NOT EXISTS warranties_seller_idx ON public.warranties(seller_id);
CREATE INDEX IF NOT EXISTS warranties_item_idx ON public.warranties(order_item_id);
CREATE UNIQUE INDEX IF NOT EXISTS warranties_serial_uidx ON public.warranties(product_id, lower(serial_number))
  WHERE serial_number IS NOT NULL AND status = 'active';

CREATE TABLE IF NOT EXISTS public.product_service_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number   text NOT NULL UNIQUE,
  buyer_id         uuid NOT NULL,
  seller_id        uuid NOT NULL,
  order_item_id    uuid NOT NULL REFERENCES public.order_items(id),
  seller_order_id  uuid NOT NULL REFERENCES public.seller_orders(id),
  product_id       uuid NOT NULL REFERENCES public.products(id),
  warranty_id      uuid REFERENCES public.warranties(id),
  in_warranty      boolean NOT NULL,
  issue_type       text NOT NULL CHECK (issue_type IN ('not_working','tripping','noise_heat','physical_damage','maintenance','other')),
  description      text NOT NULL,
  site_address     text NOT NULL,
  site_contact     text NOT NULL,
  site_phone       text NOT NULL,
  preferred_date   date,
  status           text NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open','scheduled','resolved','closed','declined','cancelled')),
  visit_date       date,
  technician_name  text,
  technician_phone text,
  charge           numeric(14,2) CHECK (charge IS NULL OR charge >= 0),
  supplier_note    text,
  resolution       text,
  rating           int CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  buyer_feedback   text,
  reopen_count     int NOT NULL DEFAULT 0,
  created_by       uuid,
  resolved_at timestamptz, closed_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_service_requests_seller_idx ON public.product_service_requests(seller_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS product_service_requests_buyer_idx ON public.product_service_requests(buyer_id, created_at DESC);

ALTER TABLE public.warranties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_service_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parties read warranties" ON public.warranties;
CREATE POLICY "parties read warranties" ON public.warranties FOR SELECT
  USING (buyer_id = auth.uid() OR seller_id = auth.uid() OR public.is_party_to_seller_order(seller_order_id));
DROP POLICY IF EXISTS "parties read service requests" ON public.product_service_requests;
CREATE POLICY "parties read service requests" ON public.product_service_requests FOR SELECT
  USING (buyer_id = auth.uid() OR seller_id = auth.uid() OR public.is_party_to_seller_order(seller_order_id));
REVOKE ALL ON public.warranties, public.product_service_requests FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.warranties, public.product_service_requests FROM authenticated;
GRANT SELECT ON public.warranties, public.product_service_requests TO authenticated;

-- ------------------------------------------- what a buyer can register
CREATE OR REPLACE FUNCTION public.warranty_lines(p_seller_order uuid)
RETURNS TABLE (order_item_id uuid, product_id uuid, product_name text, quantity int, registered bigint,
               warranty_months int, delivered_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT oi.id, oi.product_id, p.name, oi.quantity,
         (SELECT count(*) FROM warranties w WHERE w.order_item_id = oi.id AND w.status = 'active'),
         coalesce(o.warranty_months, p.warranty_months),
         coalesce(so.delivered_at, (SELECT max(received_at) FROM shipments s WHERE s.seller_order_id = so.id))::date
  FROM order_items oi
  JOIN seller_orders so ON so.id = oi.seller_order_id
  JOIN products p ON p.id = oi.product_id
  LEFT JOIN supplier_offers o ON o.id = oi.offer_id
  WHERE oi.seller_order_id = p_seller_order AND public.is_party_to_seller_order(p_seller_order)
  ORDER BY p.name;
$$;

-- ------------------------------------------------- 6b: register warranty
-- One warranty per unit. p_serials may be empty (registers one unit without a serial).
-- p_months is used only when the supplier hasn't stated a warranty period.
CREATE OR REPLACE FUNCTION public.register_warranty(p_order_item uuid, p_serials text[], p_months int DEFAULT NULL)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l record; so record; v_serials text[]; v_months int; v_src text; v_start date; s text; n int := 0;
BEGIN
  SELECT oi.*, o.buyer_id INTO so FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = p_order_item;
  IF so.id IS NULL OR NOT public.is_party_to_seller_order(so.seller_order_id, 'buyer') THEN
    RAISE EXCEPTION 'Only the buyer can register a warranty' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO l FROM public.warranty_lines(so.seller_order_id) WHERE order_item_id = p_order_item;
  IF l.delivered_on IS NULL THEN RAISE EXCEPTION 'You can register a warranty once the item is delivered'; END IF;

  IF l.warranty_months IS NOT NULL AND l.warranty_months > 0 THEN v_months := l.warranty_months; v_src := 'supplier';
  ELSIF l.warranty_months = 0 THEN RAISE EXCEPTION 'The supplier says this product has no warranty';
  ELSIF p_months IS NULL OR p_months NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'Enter the warranty period from the warranty card (months)';
  ELSE v_months := p_months; v_src := 'buyer'; END IF;

  v_serials := ARRAY(SELECT DISTINCT ON (lower(btrim(x))) btrim(x) FROM unnest(coalesce(p_serials, '{}')) x WHERE btrim(x) <> '');
  IF cardinality(v_serials) = 0 THEN v_serials := ARRAY[NULL::text]; END IF;
  IF l.registered + cardinality(v_serials) > l.quantity THEN
    RAISE EXCEPTION 'You bought % and have already registered %', l.quantity, l.registered;
  END IF;
  v_start := l.delivered_on;

  FOREACH s IN ARRAY v_serials LOOP
    IF s IS NOT NULL AND EXISTS (SELECT 1 FROM warranties WHERE product_id = l.product_id AND lower(serial_number) = lower(s) AND status = 'active') THEN
      RAISE EXCEPTION 'Serial number % is already registered', s;
    END IF;
    INSERT INTO warranties(warranty_number, buyer_id, seller_id, order_item_id, seller_order_id, product_id, serial_number,
                           starts_on, months, expires_on, months_source, created_by)
    SELECT 'WTY-' || to_char(now(),'YYYY') || '-' || lpad(nextval('warranty_number_seq')::text, 6, '0'),
           so.buyer_id, sor.seller_id, p_order_item, so.seller_order_id, l.product_id, s,
           v_start, v_months, (v_start + make_interval(months => v_months))::date, v_src, auth.uid()
    FROM seller_orders sor WHERE sor.id = so.seller_order_id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- supplier: state the warranty period on their product or offer
CREATE OR REPLACE FUNCTION public.set_warranty_months(p_product uuid, p_offer uuid, p_months int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_months IS NOT NULL AND p_months NOT BETWEEN 0 AND 240 THEN RAISE EXCEPTION 'Warranty must be 0 to 240 months'; END IF;
  IF p_offer IS NULL THEN
    UPDATE products SET warranty_months = p_months WHERE id = p_product AND vendor_id = auth.uid();
  ELSE
    UPDATE supplier_offers SET warranty_months = p_months, updated_at = now() WHERE id = p_offer AND supplier_id = auth.uid();
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not your listing' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

-- ------------------------------------------------ 6c: raise a service request
CREATE OR REPLACE FUNCTION public.request_service(p_order_item uuid, p_warranty uuid, p_issue text, p_description text,
                                                  p_address text, p_contact text, p_phone text, p_date date DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE oi record; w record; v_id uuid; v_in boolean;
BEGIN
  SELECT i.*, o.buyer_id, so.seller_id, so.status AS so_status INTO oi
  FROM order_items i JOIN orders o ON o.id = i.order_id JOIN seller_orders so ON so.id = i.seller_order_id
  WHERE i.id = p_order_item;
  IF oi.id IS NULL OR NOT public.is_party_to_seller_order(oi.seller_order_id, 'buyer') THEN
    RAISE EXCEPTION 'Only the buyer can ask for service' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF oi.so_status <> 'delivered' AND NOT EXISTS (SELECT 1 FROM shipments WHERE seller_order_id = oi.seller_order_id AND received_at IS NOT NULL) THEN
    RAISE EXCEPTION 'You can ask for service once the item is delivered';
  END IF;
  IF p_warranty IS NOT NULL THEN
    SELECT * INTO w FROM warranties WHERE id = p_warranty AND order_item_id = p_order_item AND status = 'active';
    IF w.id IS NULL THEN RAISE EXCEPTION 'That warranty doesn''t belong to this item'; END IF;
    v_in := w.expires_on >= current_date;
  ELSE
    SELECT * INTO w FROM warranties WHERE order_item_id = p_order_item AND status = 'active' AND expires_on >= current_date
     ORDER BY expires_on DESC LIMIT 1;
    v_in := w.id IS NOT NULL;
  END IF;
  IF p_issue NOT IN ('not_working','tripping','noise_heat','physical_damage','maintenance','other') THEN RAISE EXCEPTION 'Choose what''s wrong'; END IF;
  IF length(btrim(coalesce(p_description,''))) < 10 THEN RAISE EXCEPTION 'Describe the problem in a sentence or two'; END IF;
  IF length(btrim(coalesce(p_address,''))) < 10 THEN RAISE EXCEPTION 'Enter the full site address'; END IF;
  IF coalesce(btrim(p_contact),'') = '' THEN RAISE EXCEPTION 'Enter who will be at the site'; END IF;
  IF regexp_replace(coalesce(p_phone,''), '\D', '', 'g') !~ '^(91)?[6-9]\d{9}$' THEN RAISE EXCEPTION 'Enter a 10-digit mobile number'; END IF;
  IF p_date IS NOT NULL AND p_date < current_date THEN RAISE EXCEPTION 'Choose a date from today onwards'; END IF;
  IF EXISTS (SELECT 1 FROM product_service_requests WHERE order_item_id = p_order_item AND status IN ('open','scheduled')
             AND warranty_id IS NOT DISTINCT FROM w.id) THEN
    RAISE EXCEPTION 'There is already an open service request for this item';
  END IF;

  INSERT INTO product_service_requests(request_number, buyer_id, seller_id, order_item_id, seller_order_id, product_id, warranty_id,
                               in_warranty, issue_type, description, site_address, site_contact, site_phone, preferred_date, created_by)
  VALUES ('SRV-' || to_char(now(),'YYYY') || '-' || lpad(nextval('service_number_seq')::text, 5, '0'),
          oi.buyer_id, oi.seller_id, p_order_item, oi.seller_order_id, oi.product_id, w.id, v_in, p_issue,
          btrim(p_description), btrim(p_address), btrim(p_contact), btrim(p_phone), p_date, auth.uid())
  RETURNING id INTO v_id;

  INSERT INTO notifications(user_id, title, message, type)
  VALUES (oi.seller_id, 'Service request' || CASE WHEN v_in THEN ' (in warranty)' ELSE '' END,
          'A buyer needs service on a product you supplied. Open Service requests to schedule a visit.', 'service');
  RETURN v_id;
END $$;

-- p_action: schedule | resolve | decline (supplier) · close | reopen | cancel (buyer)
CREATE OR REPLACE FUNCTION public.update_service(p_id uuid, p_action text, p jsonb DEFAULT '{}'::jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; is_seller boolean; is_buyer boolean; v_new text; v_to uuid; v_msg text; v_date date; v_rating int;
BEGIN
  SELECT * INTO r FROM product_service_requests WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Service request not found'; END IF;
  is_seller := r.seller_id = auth.uid() OR public.is_platform_admin();
  is_buyer  := public.is_party_to_seller_order(r.seller_order_id, 'buyer') AND r.seller_id <> auth.uid();

  IF p_action = 'schedule' AND is_seller AND r.status IN ('open','scheduled') THEN
    v_date := (p->>'date')::date;
    IF v_date IS NULL OR v_date < current_date THEN RAISE EXCEPTION 'Choose a visit date from today onwards'; END IF;
    IF coalesce(btrim(p->>'technician_name'),'') = '' THEN RAISE EXCEPTION 'Enter the technician''s name'; END IF;
    IF regexp_replace(coalesce(p->>'technician_phone',''), '\D', '', 'g') !~ '^(91)?[6-9]\d{9}$' THEN
      RAISE EXCEPTION 'Enter the technician''s 10-digit mobile number';
    END IF;
    v_new := 'scheduled';
    UPDATE product_service_requests SET status = v_new, visit_date = v_date, technician_name = btrim(p->>'technician_name'),
           technician_phone = btrim(p->>'technician_phone'), supplier_note = coalesce(nullif(btrim(p->>'note'),''), supplier_note),
           updated_at = now() WHERE id = p_id;
    v_to := r.buyer_id;
    v_msg := format('Service visit for %s on %s. Technician: %s, %s.', r.request_number, to_char(v_date,'DD Mon YYYY'),
                    btrim(p->>'technician_name'), btrim(p->>'technician_phone'));
  ELSIF p_action = 'resolve' AND is_seller AND r.status IN ('open','scheduled') THEN
    IF coalesce(btrim(p->>'resolution'),'') = '' THEN RAISE EXCEPTION 'Describe what was done'; END IF;
    IF nullif(p->>'charge','') IS NOT NULL AND (p->>'charge') !~ '^\d+(\.\d+)?$' THEN RAISE EXCEPTION 'Charge must be a number'; END IF;
    IF r.in_warranty AND coalesce(nullif(p->>'charge','')::numeric, 0) > 0 AND coalesce(btrim(p->>'note'),'') = '' THEN
      RAISE EXCEPTION 'This is under warranty — explain why there is a charge';
    END IF;
    v_new := 'resolved';
    UPDATE product_service_requests SET status = v_new, resolution = btrim(p->>'resolution'),
           charge = coalesce(nullif(p->>'charge','')::numeric, 0),
           supplier_note = coalesce(nullif(btrim(p->>'note'),''), supplier_note), resolved_at = now(), updated_at = now()
     WHERE id = p_id;
    v_to := r.buyer_id;
    v_msg := format('Service request %s is resolved. Please confirm it''s working.', r.request_number);
  ELSIF p_action = 'decline' AND is_seller AND r.status IN ('open','scheduled') THEN
    IF coalesce(btrim(p->>'note'),'') = '' THEN RAISE EXCEPTION 'Tell the buyer why'; END IF;
    v_new := 'declined';
    UPDATE product_service_requests SET status = v_new, supplier_note = btrim(p->>'note'), updated_at = now() WHERE id = p_id;
    v_to := r.buyer_id;
    v_msg := format('Service request %s was declined: %s', r.request_number, btrim(p->>'note'));
  ELSIF p_action = 'close' AND is_buyer AND r.status = 'resolved' THEN
    v_rating := nullif(p->>'rating','')::int;
    IF v_rating IS NULL OR v_rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Give a rating from 1 to 5'; END IF;
    v_new := 'closed';
    UPDATE product_service_requests SET status = v_new, rating = v_rating, buyer_feedback = nullif(btrim(p->>'comment'),''),
           closed_at = now(), updated_at = now() WHERE id = p_id;
    v_to := r.seller_id;
    v_msg := format('The buyer closed service request %s (%s/5).', r.request_number, v_rating);
  ELSIF p_action = 'reopen' AND is_buyer AND r.status IN ('resolved','declined') THEN
    IF coalesce(btrim(p->>'comment'),'') = '' THEN RAISE EXCEPTION 'Describe what is still wrong'; END IF;
    v_new := 'open';
    UPDATE product_service_requests SET status = v_new, buyer_feedback = btrim(p->>'comment'), reopen_count = reopen_count + 1,
           updated_at = now() WHERE id = p_id;
    v_to := r.seller_id;
    v_msg := format('The buyer reopened service request %s: %s', r.request_number, btrim(p->>'comment'));
  ELSIF p_action = 'cancel' AND is_buyer AND r.status IN ('open','scheduled') THEN
    v_new := 'cancelled';
    UPDATE product_service_requests SET status = v_new, updated_at = now() WHERE id = p_id;
    v_to := r.seller_id;
    v_msg := format('The buyer cancelled service request %s.', r.request_number);
  ELSIF NOT (is_seller OR is_buyer) THEN
    RAISE EXCEPTION 'Not your service request' USING ERRCODE = 'insufficient_privilege';
  ELSE
    RAISE EXCEPTION 'This request is % — that step isn''t possible now', r.status;
  END IF;

  INSERT INTO notifications(user_id, title, message, type) VALUES (v_to, 'Service update', v_msg, 'service');
  RETURN v_new;
END $$;

-- Stock list now also shows each item's warranty period.
DROP FUNCTION IF EXISTS public.my_stock();
CREATE OR REPLACE FUNCTION public.my_stock()
RETURNS TABLE (product_id uuid, offer_id uuid, name text, model_number text, price numeric,
               stock_quantity int, low_stock_threshold int, is_low boolean, status text, last_change timestamptz,
               warranty_months int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, NULL::uuid, p.name, p.model_number, p.price, p.stock_quantity, p.low_stock_threshold,
         p.stock_quantity IS NOT NULL AND p.stock_quantity <= coalesce(p.low_stock_threshold, 0),
         coalesce(p.status, 'active'),
         (SELECT max(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.offer_id IS NULL),
         p.warranty_months
  FROM products p WHERE p.vendor_id = auth.uid()
  UNION ALL
  SELECT o.product_id, o.id, p.name, p.model_number, o.price, o.stock_quantity, o.low_stock_threshold,
         o.stock_quantity IS NOT NULL AND o.stock_quantity <= coalesce(o.low_stock_threshold, 0),
         o.status, (SELECT max(m.created_at) FROM stock_movements m WHERE m.offer_id = o.id), coalesce(o.warranty_months, p.warranty_months)
  FROM supplier_offers o JOIN products p ON p.id = o.product_id
  WHERE o.supplier_id = auth.uid() AND o.source <> 'legacy_product' AND o.status <> 'archived'
  ORDER BY 8 DESC, 3;
$$;

REVOKE ALL ON FUNCTION public.my_stock() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_stock() TO authenticated;

REVOKE ALL ON FUNCTION public.warranty_lines(uuid), public.register_warranty(uuid, text[], int),
       public.set_warranty_months(uuid, uuid, int),
       public.request_service(uuid, uuid, text, text, text, text, text, date),
       public.update_service(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.warranty_lines(uuid), public.register_warranty(uuid, text[], int),
      public.set_warranty_months(uuid, uuid, int),
      public.request_service(uuid, uuid, text, text, text, text, text, date),
      public.update_service(uuid, text, jsonb) TO authenticated;
