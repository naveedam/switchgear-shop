-- Undo Phase 5a: restores the original place_order and removes offer checkout.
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
  CREATE TEMP TABLE _lines ON COMMIT DROP AS
  SELECT (e->>'product_id')::uuid AS product_id,
         sum((e->>'quantity')::integer)::integer AS quantity
  FROM jsonb_array_elements(p_items) e
  GROUP BY 1;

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

  CREATE TEMP TABLE _priced ON COMMIT DROP AS
  SELECT l.product_id, l.quantity, p.vendor_id,
         public.unit_price_for(l.product_id, l.quantity, v_uid) AS unit_price
  FROM _lines l JOIN public.products p ON p.id = l.product_id;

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

    INSERT INTO public.order_items (order_id, seller_order_id, product_id,
                                    quantity, unit_price, total_price)
    SELECT v_order_id, v_so_id, product_id, quantity, unit_price, unit_price * quantity
    FROM _priced WHERE vendor_id = r.vendor_id;
  END LOOP;

  -- Reserve stock (only for products that track it).
  UPDATE public.products p
     SET stock_quantity = p.stock_quantity - pr.quantity
    FROM _priced pr
   WHERE p.id = pr.product_id AND p.stock_quantity IS NOT NULL;

  RETURN jsonb_build_object('order_id', v_order_id, 'total_amount', v_total,
                            'seller_count', v_sellers);
END $$;
REVOKE ALL ON FUNCTION public.place_order(jsonb, jsonb, jsonb, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, jsonb, jsonb, text, text, text) TO authenticated;
DROP FUNCTION IF EXISTS public.price_cart_offers(jsonb);
DROP FUNCTION IF EXISTS public.product_offers(uuid);
DROP FUNCTION IF EXISTS public.offer_price_for(uuid, uuid);
DROP INDEX IF EXISTS public.supplier_offers_product_idx;
-- order_items.offer_id is kept if any order used an offer, so those orders stay traceable.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.order_items WHERE offer_id IS NOT NULL) THEN
    ALTER TABLE public.order_items DROP COLUMN IF EXISTS offer_id;
  END IF;
END $$;
ALTER TABLE public.cart_items DROP COLUMN IF EXISTS offer_id;
