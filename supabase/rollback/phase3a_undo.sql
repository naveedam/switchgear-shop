-- Phase 3a UNDO — restores the original accept_quote_items and removes purchase orders.
-- Orders already created from POs stay as normal orders.
BEGIN;
CREATE OR REPLACE FUNCTION public.accept_quote_items(p_rfq_id uuid, p_quote_item_ids uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_order_id uuid; v_total numeric(14,2); v_sellers integer; r record; v_so_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rfqs WHERE id = p_rfq_id AND (buyer_id = v_uid OR public.is_platform_admin())) THEN
    RAISE EXCEPTION 'RFQ not found'; END IF;
  IF coalesce(array_length(p_quote_item_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Select at least one quoted item'; END IF;
  CREATE TEMP TABLE _qi ON COMMIT DROP AS
  SELECT qi.*, q.seller_id FROM public.seller_quote_items qi JOIN public.seller_quotes q ON q.id = qi.quote_id
  WHERE qi.id = ANY (p_quote_item_ids) AND q.rfq_id = p_rfq_id AND q.status IN ('submitted', 'revised', 'partially_accepted');
  IF (SELECT count(*) FROM _qi) <> array_length(p_quote_item_ids, 1) THEN
    RAISE EXCEPTION 'Some quoted items are invalid, expired or belong to another RFQ'; END IF;
  SELECT sum(total_price), count(DISTINCT seller_id) INTO v_total, v_sellers FROM _qi;
  INSERT INTO public.orders (buyer_id, rfq_id, total_amount, status, payment_status, is_multi_seller)
  SELECT buyer_id, p_rfq_id, v_total, 'pending', 'pending', v_sellers > 1 FROM public.rfqs WHERE id = p_rfq_id RETURNING id INTO v_order_id;
  FOR r IN SELECT seller_id, min(quote_id::text)::uuid AS quote_id, sum(total_price) AS total, sum(coalesce(tax_amount, 0)) AS tax FROM _qi GROUP BY seller_id LOOP
    INSERT INTO public.seller_orders (order_id, seller_id, rfq_id, quote_id, status, subtotal, tax_amount, total_amount)
    VALUES (v_order_id, r.seller_id, p_rfq_id, r.quote_id, 'pending', r.total - r.tax, r.tax, r.total) RETURNING id INTO v_so_id;
    INSERT INTO public.order_items (order_id, seller_order_id, product_id, quantity, unit_price, total_price)
    SELECT v_order_id, v_so_id, product_id, quoted_quantity, unit_price, total_price FROM _qi WHERE seller_id = r.seller_id;
  END LOOP;
  UPDATE public.seller_quote_items SET status = 'accepted' WHERE id = ANY (p_quote_item_ids);
  UPDATE public.seller_quotes q SET status = 'accepted' WHERE q.id IN (SELECT DISTINCT quote_id FROM _qi);
  UPDATE public.rfqs SET status = 'converted' WHERE id = p_rfq_id;
  RETURN v_order_id;
END $$;
DROP FUNCTION IF EXISTS public.set_po_approval_limit(uuid, numeric);
DROP FUNCTION IF EXISTS public.cancel_po(uuid);
DROP FUNCTION IF EXISTS public.decide_po(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.raise_po(uuid, uuid[], text, date);
DROP FUNCTION IF EXISTS public._issue_po(uuid);
DROP TABLE IF EXISTS public.purchase_order_items;
DROP TABLE IF EXISTS public.purchase_orders;
DROP SEQUENCE IF EXISTS public.po_number_seq;
ALTER TABLE public.rfqs DROP COLUMN IF EXISTS organisation_id;
ALTER TABLE public.organisations DROP COLUMN IF EXISTS po_approval_limit;
COMMIT;
