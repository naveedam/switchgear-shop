-- ============================================================================
-- Phase 5a — Checkout across several suppliers' offers  (ADDITIVE)
--   A product can be bought from any supplier offering it. The cart line keeps
--   the chosen offer; place_order() prices and splits by the offer's supplier.
--   Lines without an offer behave exactly as before.
-- Undo: supabase/rollback/phase5a_undo.sql
-- ============================================================================

ALTER TABLE public.cart_items  ADD COLUMN IF NOT EXISTS offer_id uuid REFERENCES public.supplier_offers(id) ON DELETE SET NULL;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS offer_id uuid REFERENCES public.supplier_offers(id);
CREATE INDEX IF NOT EXISTS supplier_offers_product_idx ON public.supplier_offers(product_id) WHERE status = 'active';

-- Offer price for a buyer: the offer price less that supplier's account discount.
CREATE OR REPLACE FUNCTION public.offer_price_for(p_offer uuid, p_buyer uuid DEFAULT auth.uid())
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT round(o.price * (1 - coalesce(r.discount_pct, 0) / 100.0), 2)
  FROM supplier_offers o
  LEFT JOIN buyer_seller_rates r ON r.seller_id = o.supplier_id AND r.buyer_id = p_buyer
       AND (r.valid_until IS NULL OR r.valid_until >= current_date)
  WHERE o.id = p_offer;
$$;

-- Every seller of a product, cheapest first. offer_id is null for the product's own listing.
CREATE OR REPLACE FUNCTION public.product_offers(p_product uuid)
RETURNS TABLE (offer_id uuid, supplier_id uuid, supplier_name text, unit_price numeric, list_price numeric,
               stock_quantity int, min_order_quantity int, lead_time_days int, dispatch_city text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM (
    SELECT NULL::uuid, p.vendor_id, c.name, public.unit_price_for(p.id, greatest(coalesce(p.min_order_quantity,1),1), auth.uid()),
           p.price, p.stock_quantity, coalesce(p.min_order_quantity, 1), p.lead_time_days, p.dispatch_city
    FROM products p JOIN companies c ON c.id = p.vendor_id AND c.status = 'active'
    WHERE p.id = p_product AND coalesce(p.status,'active') = 'active' AND p.price > 0
    UNION ALL
    SELECT o.id, o.supplier_id, c.name, public.offer_price_for(o.id, auth.uid()), o.price,
           o.stock_quantity, o.min_order_quantity, o.lead_time_days, o.dispatch_city
    FROM supplier_offers o JOIN companies c ON c.id = o.supplier_id AND c.status = 'active'
    JOIN products p ON p.id = o.product_id AND coalesce(p.status,'active') = 'active'
    WHERE o.product_id = p_product AND o.status = 'active' AND o.source <> 'legacy_product' AND o.price > 0
  ) x ORDER BY 4, 8 NULLS LAST;
$$;

-- What the buyer will pay for each cart line, and who sells it.
CREATE OR REPLACE FUNCTION public.price_cart_offers(p_items jsonb)
RETURNS TABLE (product_id uuid, offer_id uuid, quantity int, unit_price numeric, list_price numeric,
               seller_id uuid, seller_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH l AS (
    SELECT (e->>'product_id')::uuid AS pid,
           (SELECT o.id FROM supplier_offers o WHERE o.id = nullif(e->>'offer_id','')::uuid
              AND o.product_id = (e->>'product_id')::uuid AND o.source <> 'legacy_product') AS oid,
           sum((e->>'quantity')::integer)::int AS qty
    FROM jsonb_array_elements(p_items) e GROUP BY 1, 2)
  SELECT l.pid, l.oid, l.qty,
         CASE WHEN l.oid IS NULL THEN public.unit_price_for(l.pid, greatest(l.qty,1), auth.uid())
              ELSE public.offer_price_for(l.oid, auth.uid()) END,
         coalesce(o.price, p.price), coalesce(o.supplier_id, p.vendor_id), c.name
  FROM l JOIN products p ON p.id = l.pid
  LEFT JOIN supplier_offers o ON o.id = l.oid
  LEFT JOIN companies c ON c.id = coalesce(o.supplier_id, p.vendor_id);
$$;

-- place_order: same as before, plus offer lines.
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
  IF p_payment_method NOT IN ('razorpay', 'bank_transfer') THEN
    RAISE EXCEPTION 'Unknown payment method';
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
REVOKE ALL ON FUNCTION public.offer_price_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.product_offers(uuid), public.price_cart_offers(jsonb) TO anon, authenticated;
