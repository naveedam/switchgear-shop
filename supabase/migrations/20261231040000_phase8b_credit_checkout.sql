-- Phase 8b — Pay on credit terms at checkout (approved buyers, within limit, sellers who accept terms)
-- place_order gains a 'credit_terms' method usable only via place_order_on_credit.
CREATE OR REPLACE FUNCTION public.place_order(
  p_items             jsonb,
  p_shipping          jsonb,
  p_buyer             jsonb,
  p_payment_method    text DEFAULT 'razorpay',
  p_payment_reference text DEFAULT NULL,
  p_payment_proof_url text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_order_id  uuid;
  v_total     numeric(14,2) := 0;
  v_sellers   integer;
  r           record;
  v_so_id     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '28000';
  END IF;
  IF p_payment_method NOT IN ('razorpay', 'bank_transfer', 'credit_terms') THEN
    RAISE EXCEPTION 'Unknown payment method';
  END IF;
  -- credit terms only through place_order_on_credit, which checks the buyer's approval and limit
  IF p_payment_method = 'credit_terms' AND coalesce(current_setting('app.credit_order', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Use credit-terms checkout';
  END IF;
  IF p_payment_method = 'bank_transfer' AND coalesce(trim(p_payment_reference), '') = '' THEN
    RAISE EXCEPTION 'UTR number is required for bank transfer';
  END IF;
  IF p_payment_proof_url IS NOT NULL AND p_payment_proof_url NOT LIKE v_uid::text || '/%' THEN
    RAISE EXCEPTION 'Invalid payment proof path';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart is empty';
  END IF;
  IF jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'Too many lines in one order (max 200)';
  END IF;

  -- Normalise cart lines and price them from the database, locking rows.
  DROP TABLE IF EXISTS _lines, _priced;
  -- offer_id is optional; an offer copied from the product's own listing counts as no offer.
  CREATE TEMP TABLE _lines ON COMMIT DROP AS
  SELECT (e->>'product_id')::uuid AS product_id,
         (SELECT o.id FROM public.supplier_offers o
           WHERE o.id = nullif(e->>'offer_id','')::uuid AND o.source <> 'legacy_product') AS offer_id,
         sum((e->>'quantity')::integer)::integer AS quantity
  FROM jsonb_array_elements(p_items) e
  GROUP BY 1, 2;

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) e
             WHERE nullif(e->>'offer_id','') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.supplier_offers o WHERE o.id = (e->>'offer_id')::uuid
                                 AND o.product_id = (e->>'product_id')::uuid)) THEN
    RAISE EXCEPTION 'A seller offer in your cart is no longer available';
  END IF;

  IF EXISTS (SELECT 1 FROM _lines WHERE quantity IS NULL OR quantity < 1 OR quantity > 100000) THEN
    RAISE EXCEPTION 'Invalid quantity';
  END IF;

  IF EXISTS (SELECT 1 FROM _lines l
             WHERE NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = l.product_id)) THEN
    RAISE EXCEPTION 'A product in your cart no longer exists';
  END IF;

  FOR r IN
    SELECT l.product_id, l.quantity, p.name, p.status, p.stock_quantity,
           p.min_order_quantity, p.vendor_id, p.price
    FROM _lines l
    JOIN public.products p ON p.id = l.product_id
    WHERE l.offer_id IS NULL
    ORDER BY l.product_id
    FOR UPDATE OF p
  LOOP
    IF r.status IS NOT NULL AND r.status <> 'active' THEN
      RAISE EXCEPTION '% is not available right now', r.name;
    END IF;
    IF r.vendor_id IS NULL THEN
      RAISE EXCEPTION '% has no seller assigned', r.name;
    END IF;
    IF r.price IS NULL OR r.price <= 0 THEN
      RAISE EXCEPTION '% is quote-only. Please raise an RFQ.', r.name;
    END IF;
    IF r.min_order_quantity IS NOT NULL AND r.quantity < r.min_order_quantity THEN
      RAISE EXCEPTION '% has a minimum order of %', r.name, r.min_order_quantity;
    END IF;
    IF r.stock_quantity IS NOT NULL AND r.stock_quantity < r.quantity THEN
      RAISE EXCEPTION 'Only % units of % in stock', r.stock_quantity, r.name;
    END IF;
  END LOOP;

  FOR r IN
    SELECT l.quantity, p.name, o.status, o.stock_quantity, o.min_order_quantity, o.price, c.status AS seller_status
    FROM _lines l
    JOIN public.supplier_offers o ON o.id = l.offer_id
    JOIN public.products p ON p.id = l.product_id
    JOIN public.companies c ON c.id = o.supplier_id
    WHERE l.offer_id IS NOT NULL
    ORDER BY l.offer_id
    FOR UPDATE OF o
  LOOP
    IF r.status <> 'active' OR r.seller_status <> 'active' THEN
      RAISE EXCEPTION 'The seller you chose for % is not selling it right now', r.name;
    END IF;
    IF r.price IS NULL OR r.price <= 0 THEN
      RAISE EXCEPTION '% is quote-only from this seller. Please raise an RFQ.', r.name;
    END IF;
    IF r.quantity < r.min_order_quantity THEN
      RAISE EXCEPTION '% has a minimum order of % from this seller', r.name, r.min_order_quantity;
    END IF;
    IF r.stock_quantity IS NOT NULL AND r.stock_quantity < r.quantity THEN
      RAISE EXCEPTION 'Only % units of % in stock with this seller', r.stock_quantity, r.name;
    END IF;
  END LOOP;

  CREATE TEMP TABLE _priced ON COMMIT DROP AS
  SELECT l.product_id, l.offer_id, l.quantity,
         coalesce(o.supplier_id, p.vendor_id) AS vendor_id,
         CASE WHEN l.offer_id IS NULL THEN public.unit_price_for(l.product_id, l.quantity, v_uid)
              ELSE public.offer_price_for(l.offer_id, v_uid) END AS unit_price
  FROM _lines l JOIN public.products p ON p.id = l.product_id
  LEFT JOIN public.supplier_offers o ON o.id = l.offer_id;

  SELECT sum(unit_price * quantity), count(DISTINCT vendor_id)
    INTO v_total, v_sellers FROM _priced;

  INSERT INTO public.orders (
    buyer_id, total_amount, shipping_address, status, payment_status,
    payment_method, payment_reference, payment_proof_url,
    buyer_gstin, buyer_company_name, buyer_email, buyer_phone, is_multi_seller)
  VALUES (
    v_uid, v_total, p_shipping, 'pending', 'pending',
    p_payment_method, nullif(trim(p_payment_reference), ''), p_payment_proof_url,
    nullif(p_buyer->>'gstin', ''), nullif(p_buyer->>'company_name', ''),
    p_buyer->>'email', p_buyer->>'phone', v_sellers > 1)
  RETURNING id INTO v_order_id;

  FOR r IN SELECT vendor_id, sum(unit_price * quantity) AS subtotal
           FROM _priced GROUP BY vendor_id LOOP
    INSERT INTO public.seller_orders (order_id, seller_id, status, subtotal,
                                      tax_amount, shipping_amount, total_amount)
    VALUES (v_order_id, r.vendor_id, 'pending', r.subtotal, 0, 0, r.subtotal)
    RETURNING id INTO v_so_id;

    INSERT INTO public.order_items (order_id, seller_order_id, product_id, offer_id,
                                    quantity, unit_price, total_price)
    SELECT v_order_id, v_so_id, product_id, offer_id, quantity, unit_price, unit_price * quantity
    FROM _priced WHERE vendor_id = r.vendor_id;
  END LOOP;

  -- Reserve stock (only for products that track it).
  UPDATE public.products p
     SET stock_quantity = p.stock_quantity - pr.quantity
    FROM _priced pr
   WHERE p.id = pr.product_id AND pr.offer_id IS NULL AND p.stock_quantity IS NOT NULL;
  UPDATE public.supplier_offers o
     SET stock_quantity = o.stock_quantity - pr.quantity, updated_at = now()
    FROM _priced pr
   WHERE o.id = pr.offer_id AND o.stock_quantity IS NOT NULL;

  RETURN jsonb_build_object('order_id', v_order_id, 'total_amount', v_total,
                            'seller_count', v_sellers);
END $$;
REVOKE ALL ON FUNCTION public.place_order(jsonb, jsonb, jsonb, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, jsonb, jsonb, text, text, text) TO authenticated;

-- ------------------------------------------------------------ orders on credit
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS credit_org_id uuid REFERENCES public.organisations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS credit_days   integer;
CREATE INDEX IF NOT EXISTS orders_credit_org_idx ON public.orders(credit_org_id) WHERE credit_org_id IS NOT NULL;

-- Amount the organisation owes on credit: credit orders not yet paid or cancelled.
CREATE OR REPLACE FUNCTION public.credit_exposure(p_org uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(o.total_amount), 0) FROM orders o
  WHERE o.credit_org_id = p_org
    AND coalesce(o.payment_status, '') NOT IN ('completed', 'paid', 'refunded')
    AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected');
$$;

-- Organisations the signed-in user can order on credit for, with what is left.
CREATE OR REPLACE FUNCTION public.credit_checkout_options()
RETURNS TABLE(organisation_id uuid, org_name text, max_credit_days integer, credit_limit numeric, available numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.organisation_id, o.name, b.max_credit_days, b.credit_limit,
         greatest(b.credit_limit - public.credit_exposure(b.organisation_id), 0)
  FROM buyer_credit_profiles b JOIN organisations o ON o.id = b.organisation_id AND o.deleted_at IS NULL
  WHERE b.status = 'approved' AND public.has_permission(b.organisation_id, 'orders.place')
  ORDER BY o.name;
$$;

CREATE OR REPLACE FUNCTION public.place_order_on_credit(p_items jsonb, p_shipping jsonb, p_buyer jsonb,
  p_org uuid, p_days integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b buyer_credit_profiles; res jsonb; oid uuid; total numeric; bad text; used numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.has_permission(p_org, 'orders.place') THEN RAISE EXCEPTION 'You cannot place orders for this organisation'; END IF;
  SELECT * INTO b FROM buyer_credit_profiles WHERE organisation_id = p_org;
  IF b.status IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'This organisation is not approved for credit terms'; END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > b.max_credit_days THEN
    RAISE EXCEPTION 'Credit period must be between 1 and % days', b.max_credit_days;
  END IF;
  used := public.credit_exposure(p_org);

  PERFORM set_config('app.credit_order', 'on', true);
  res := public.place_order(p_items, p_shipping, p_buyer, 'credit_terms', NULL, NULL);
  PERFORM set_config('app.credit_order', 'off', true);
  oid := (res->>'order_id')::uuid; total := (res->>'total_amount')::numeric;

  IF used + total > b.credit_limit THEN
    RAISE EXCEPTION 'This order (₹%) is more than your available credit (₹%)', round(total), round(greatest(b.credit_limit - used, 0));
  END IF;
  SELECT string_agg(c.name, ', ') INTO bad FROM seller_orders so JOIN companies c ON c.id = so.seller_id
   WHERE so.order_id = oid AND NOT (c.accepts_credit_terms AND coalesce(c.max_credit_days, 0) >= p_days);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'These sellers do not sell on % days credit: %. Remove their items or pay now.', p_days, bad;
  END IF;

  UPDATE orders SET credit_org_id = p_org, credit_days = p_days, updated_at = now() WHERE id = oid;
  INSERT INTO org_audit_log(organisation_id, actor_id, action, target, details)
  VALUES (p_org, auth.uid(), 'credit.order', oid::text, jsonb_build_object('total', total, 'days', p_days));
  RETURN res || jsonb_build_object('credit_days', p_days, 'due_by', (now() + make_interval(days => p_days))::date);
END $$;

-- Sellers' invoices for a credit order pick up the terms automatically and wait for the buyer's acceptance.
CREATE OR REPLACE FUNCTION public.invoice_apply_credit_terms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o orders;
BEGIN
  IF NEW.order_id IS NULL OR NEW.credit_days IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO o FROM orders WHERE id = NEW.order_id;
  IF o.credit_org_id IS NULL THEN RETURN NEW; END IF;
  NEW.buyer_org_id := o.credit_org_id;
  NEW.credit_days := o.credit_days;
  NEW.due_date := coalesce(NEW.created_at, now()) + make_interval(days => o.credit_days);
  NEW.payment_terms := 'Net ' || o.credit_days || ' days';
  NEW.buyer_acceptance := 'pending';
  IF NEW.seller_order_id IS NULL THEN
    SELECT id INTO NEW.seller_order_id FROM seller_orders WHERE order_id = NEW.order_id AND seller_id = NEW.seller_id LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS invoices_credit_terms ON public.invoices;
CREATE TRIGGER invoices_credit_terms BEFORE INSERT OR UPDATE OF order_id ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoice_apply_credit_terms();

-- Credit summary and admin queue now count unpaid credit orders as the amount used.
CREATE OR REPLACE FUNCTION public.my_credit_summary(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE b buyer_credit_profiles; used numeric;
BEGIN
  IF NOT (public.is_org_member(p_org) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO b FROM buyer_credit_profiles WHERE organisation_id = p_org;
  IF b.organisation_id IS NULL THEN RETURN jsonb_build_object('status', 'none'); END IF;
  used := public.credit_exposure(p_org);
  RETURN to_jsonb(b) || jsonb_build_object('used', used,
           'available', CASE WHEN b.status = 'approved' THEN greatest(b.credit_limit - used, 0) ELSE 0 END);
END $$;

CREATE OR REPLACE FUNCTION public.admin_credit_queue()
RETURNS TABLE(organisation_id uuid, org_name text, gstin text, status text, turnover_band text,
  requested_limit numeric, requested_days integer, credit_limit numeric, max_credit_days integer,
  treds_registered boolean, treds_platform text, treds_buyer_ref text, finance_contact text,
  applied_at timestamptz, decided_at timestamptz, decision_note text, outstanding numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  RETURN QUERY
  SELECT b.organisation_id, o.name, o.gstin, b.status, b.turnover_band, b.requested_limit, b.requested_days,
         b.credit_limit, b.max_credit_days, b.treds_registered, b.treds_platform, b.treds_buyer_ref,
         b.finance_contact, b.applied_at, b.decided_at, b.decision_note, public.credit_exposure(b.organisation_id)
  FROM buyer_credit_profiles b JOIN organisations o ON o.id = b.organisation_id
  ORDER BY (b.status = 'applied') DESC, b.applied_at DESC;
END $$;

REVOKE ALL ON FUNCTION public.credit_exposure(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invoice_apply_credit_terms() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.credit_checkout_options() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.place_order_on_credit(jsonb,jsonb,jsonb,uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.credit_checkout_options(), public.place_order_on_credit(jsonb,jsonb,jsonb,uuid,integer) TO authenticated;
