-- ============================================================================
-- Phase 5c — Returns  (ADDITIVE)
--   Buyer asks to return items from a delivered order → supplier approves or
--   rejects → pickup → supplier receives (and chooses what goes back into
--   stock) → refund, credit note or replacement is recorded.
-- Undo: supabase/rollback/phase5c_undo.sql
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.return_number_seq;

CREATE TABLE IF NOT EXISTS public.return_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_number      text NOT NULL UNIQUE,
  order_id           uuid NOT NULL REFERENCES public.orders(id),
  seller_order_id    uuid NOT NULL REFERENCES public.seller_orders(id),
  buyer_id           uuid NOT NULL,
  seller_id          uuid NOT NULL,
  status             text NOT NULL DEFAULT 'requested'
                     CHECK (status IN ('requested','approved','rejected','picked_up','received','closed','cancelled')),
  reason             text NOT NULL CHECK (reason IN ('damaged','wrong_item','not_as_described','defective','excess','other')),
  note               text,
  photo_urls         text[] NOT NULL DEFAULT '{}',
  wanted_resolution  text NOT NULL DEFAULT 'refund' CHECK (wanted_resolution IN ('refund','credit_note','replacement')),
  resolution         text CHECK (resolution IN ('refund','credit_note','replacement')),
  amount             numeric(14,2) NOT NULL DEFAULT 0,        -- value of the returned lines
  settled_amount     numeric(14,2),
  settlement_ref     text,                                    -- refund UTR / credit note no. / replacement shipment
  seller_note        text,
  pickup_details     text,
  created_by         uuid,
  decided_at         timestamptz, picked_up_at timestamptz, received_at timestamptz, closed_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_requests_seller_idx ON public.return_requests(seller_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS return_requests_so_idx ON public.return_requests(seller_order_id);

CREATE TABLE IF NOT EXISTS public.return_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id       uuid NOT NULL REFERENCES public.return_requests(id) ON DELETE CASCADE,
  order_item_id   uuid NOT NULL REFERENCES public.order_items(id),
  quantity        int NOT NULL CHECK (quantity > 0),
  unit_price      numeric(14,2) NOT NULL,
  quantity_received int CHECK (quantity_received IS NULL OR quantity_received >= 0),
  restocked       int NOT NULL DEFAULT 0 CHECK (restocked >= 0),
  condition_note  text
);
CREATE INDEX IF NOT EXISTS return_items_return_idx ON public.return_items(return_id);
CREATE INDEX IF NOT EXISTS return_items_oi_idx ON public.return_items(order_item_id);

ALTER TABLE public.return_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parties read returns" ON public.return_requests;
CREATE POLICY "parties read returns" ON public.return_requests FOR SELECT
  USING (public.is_party_to_seller_order(seller_order_id));
DROP POLICY IF EXISTS "parties read return items" ON public.return_items;
CREATE POLICY "parties read return items" ON public.return_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.return_requests r WHERE r.id = return_id
                 AND public.is_party_to_seller_order(r.seller_order_id)));
REVOKE ALL ON public.return_requests, public.return_items FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.return_requests, public.return_items FROM authenticated;
GRANT SELECT ON public.return_requests, public.return_items TO authenticated;

-- How much of each line can still be returned.
CREATE OR REPLACE FUNCTION public.returnable_lines(p_seller_order uuid)
RETURNS TABLE (order_item_id uuid, product_name text, ordered int, already_returned bigint, returnable bigint, unit_price numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT oi.id, p.name, oi.quantity,
         coalesce((SELECT sum(ri.quantity) FROM return_items ri JOIN return_requests r ON r.id = ri.return_id
                   WHERE ri.order_item_id = oi.id AND r.status NOT IN ('rejected','cancelled')), 0),
         greatest(oi.quantity - coalesce((SELECT sum(ri.quantity) FROM return_items ri JOIN return_requests r ON r.id = ri.return_id
                   WHERE ri.order_item_id = oi.id AND r.status NOT IN ('rejected','cancelled')), 0), 0),
         oi.unit_price
  FROM order_items oi JOIN products p ON p.id = oi.product_id
  WHERE oi.seller_order_id = p_seller_order AND public.is_party_to_seller_order(p_seller_order)
  ORDER BY p.name;
$$;

-- ------------------------------------------------------------ buyer: ask
-- p_items: [{ order_item_id, quantity }]
CREATE OR REPLACE FUNCTION public.request_return(p_seller_order uuid, p_items jsonb, p_reason text, p_note text,
                                                 p_wanted text DEFAULT 'refund', p_photos text[] DEFAULT '{}')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE so record; v_id uuid; e jsonb; l record; v_amount numeric := 0; v_delivered timestamptz;
BEGIN
  IF NOT public.is_party_to_seller_order(p_seller_order, 'buyer') THEN
    RAISE EXCEPTION 'Only the buyer can ask for a return' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.*, o.buyer_id INTO so FROM seller_orders s JOIN orders o ON o.id = s.order_id WHERE s.id = p_seller_order FOR UPDATE OF s;
  v_delivered := coalesce(so.delivered_at,
                          (SELECT max(received_at) FROM shipments WHERE seller_order_id = p_seller_order AND received_at IS NOT NULL));
  IF so.status <> 'delivered' AND NOT EXISTS (SELECT 1 FROM shipments WHERE seller_order_id = p_seller_order AND received_at IS NOT NULL) THEN
    RAISE EXCEPTION 'You can ask for a return once the order is delivered';
  END IF;
  IF v_delivered IS NOT NULL AND v_delivered < now() - interval '30 days' THEN
    RAISE EXCEPTION 'Returns are accepted within 30 days of delivery';
  END IF;
  IF p_reason NOT IN ('damaged','wrong_item','not_as_described','defective','excess','other') THEN RAISE EXCEPTION 'Choose a reason'; END IF;
  IF p_wanted NOT IN ('refund','credit_note','replacement') THEN RAISE EXCEPTION 'Choose refund, credit note or replacement'; END IF;
  IF p_reason = 'other' AND coalesce(btrim(p_note),'') = '' THEN RAISE EXCEPTION 'Tell the supplier what is wrong'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE (x->>'quantity')::int > 0) THEN
    RAISE EXCEPTION 'Choose what you are returning';
  END IF;

  INSERT INTO return_requests(return_number, order_id, seller_order_id, buyer_id, seller_id, reason, note,
                              wanted_resolution, photo_urls, created_by)
  VALUES ('RET-' || to_char(now(),'YYYY') || '-' || lpad(nextval('return_number_seq')::text, 5, '0'),
          so.order_id, p_seller_order, so.buyer_id, so.seller_id, p_reason, nullif(btrim(p_note),''), p_wanted,
          coalesce(ARRAY(SELECT x FROM unnest(p_photos) x WHERE x LIKE auth.uid()::text || '/%' OR x ~ '^https://'), '{}'), auth.uid())
  RETURNING id INTO v_id;

  FOR e IN SELECT value FROM jsonb_array_elements(p_items) WHERE (value->>'quantity')::int > 0 LOOP
    SELECT * INTO l FROM public.returnable_lines(p_seller_order) WHERE order_item_id = (e->>'order_item_id')::uuid;
    IF l.order_item_id IS NULL THEN RAISE EXCEPTION 'That item is not part of this order'; END IF;
    IF (e->>'quantity')::int > l.returnable THEN
      RAISE EXCEPTION 'You can return at most % of %', l.returnable, l.product_name;
    END IF;
    INSERT INTO return_items(return_id, order_item_id, quantity, unit_price)
    VALUES (v_id, l.order_item_id, (e->>'quantity')::int, l.unit_price);
    v_amount := v_amount + (e->>'quantity')::int * l.unit_price;
  END LOOP;
  UPDATE return_requests SET amount = v_amount WHERE id = v_id;

  INSERT INTO notifications(user_id, title, message, type)
  SELECT so.seller_id, 'Return requested', format('A buyer wants to return items worth ₹%s. Approve or reject it under Returns.', v_amount), 'return';
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_return(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE return_requests r SET status = 'cancelled', updated_at = now()
   WHERE r.id = p_id AND r.status IN ('requested','approved')
     AND public.is_party_to_seller_order(r.seller_order_id, 'buyer');
  IF NOT FOUND THEN RAISE EXCEPTION 'This return can no longer be cancelled'; END IF;
END $$;

-- ------------------------------------------------------- supplier steps
-- p_action: approve | reject | picked_up | close
CREATE OR REPLACE FUNCTION public.update_return(p_id uuid, p_action text, p_note text DEFAULT NULL,
                                                p_resolution text DEFAULT NULL, p_amount numeric DEFAULT NULL,
                                                p_ref text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_new text; v_msg text;
BEGIN
  SELECT * INTO r FROM return_requests WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL OR NOT (r.seller_id = auth.uid() OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Only the supplier can do this' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_action = 'approve' AND r.status = 'requested' THEN
    v_new := 'approved';
    UPDATE return_requests SET status = v_new, seller_note = nullif(btrim(p_note),''), pickup_details = nullif(btrim(p_ref),''),
           decided_at = now(), updated_at = now() WHERE id = p_id;
    v_msg := format('Return %s was approved.%s', r.return_number, coalesce(' Pickup: ' || nullif(btrim(p_ref),''), ''));
  ELSIF p_action = 'reject' AND r.status = 'requested' THEN
    IF coalesce(btrim(p_note),'') = '' THEN RAISE EXCEPTION 'Give the buyer a reason'; END IF;
    v_new := 'rejected';
    UPDATE return_requests SET status = v_new, seller_note = p_note, decided_at = now(), updated_at = now() WHERE id = p_id;
    v_msg := format('Return %s was not accepted: %s', r.return_number, p_note);
  ELSIF p_action = 'picked_up' AND r.status = 'approved' THEN
    v_new := 'picked_up';
    UPDATE return_requests SET status = v_new, picked_up_at = now(),
           pickup_details = coalesce(nullif(btrim(p_ref),''), pickup_details), updated_at = now() WHERE id = p_id;
    v_msg := format('Items for return %s were picked up.', r.return_number);
  ELSIF p_action = 'close' AND r.status = 'received' THEN
    IF p_resolution NOT IN ('refund','credit_note','replacement') THEN RAISE EXCEPTION 'Choose refund, credit note or replacement'; END IF;
    IF p_resolution <> 'replacement' AND (p_amount IS NULL OR p_amount < 0 OR p_amount > r.amount) THEN
      RAISE EXCEPTION 'Amount must be between 0 and ₹%', r.amount;
    END IF;
    IF coalesce(btrim(p_ref),'') = '' THEN
      RAISE EXCEPTION 'Enter the %', CASE p_resolution WHEN 'refund' THEN 'refund reference (UTR)'
                                                       WHEN 'credit_note' THEN 'credit note number' ELSE 'replacement shipment or note' END;
    END IF;
    v_new := 'closed';
    UPDATE return_requests SET status = v_new, resolution = p_resolution,
           settled_amount = CASE WHEN p_resolution = 'replacement' THEN 0 ELSE round(p_amount, 2) END,
           settlement_ref = btrim(p_ref), seller_note = coalesce(nullif(btrim(p_note),''), seller_note),
           closed_at = now(), updated_at = now() WHERE id = p_id;
    v_msg := format('Return %s is settled: %s%s (%s).', r.return_number,
                    replace(p_resolution, '_', ' '),
                    CASE WHEN p_resolution = 'replacement' THEN '' ELSE ' of ₹' || round(p_amount,2) END, btrim(p_ref));
  ELSE
    RAISE EXCEPTION 'This return is % — that step isn''t possible now', r.status;
  END IF;

  INSERT INTO notifications(user_id, title, message, type) VALUES (r.buyer_id, 'Return update', v_msg, 'return');
  RETURN v_new;
END $$;

-- Supplier records what arrived. p_items: [{ return_item_id, received, restock, note }]
-- restock = how many go back into sellable stock (the rest stays out, e.g. damaged).
CREATE OR REPLACE FUNCTION public.receive_return(p_id uuid, p_items jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; e jsonb; ri record; v_recv int; v_restock int;
BEGIN
  SELECT * INTO r FROM return_requests WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL OR NOT (r.seller_id = auth.uid() OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Only the supplier can do this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.status NOT IN ('approved','picked_up') THEN RAISE EXCEPTION 'This return is %', r.status; END IF;

  PERFORM set_config('app.stock_reason', 'returned', true);
  PERFORM set_config('app.stock_note', r.return_number, true);
  FOR ri IN SELECT i.*, oi.product_id, oi.offer_id FROM return_items i JOIN order_items oi ON oi.id = i.order_item_id
            WHERE i.return_id = p_id LOOP
    SELECT value INTO e FROM jsonb_array_elements(p_items) WHERE (value->>'return_item_id')::uuid = ri.id;
    v_recv := coalesce((e->>'received')::int, ri.quantity);
    v_restock := coalesce((e->>'restock')::int, 0);
    IF v_recv < 0 OR v_recv > ri.quantity THEN RAISE EXCEPTION 'Received must be 0 to %', ri.quantity; END IF;
    IF v_restock < 0 OR v_restock > v_recv THEN RAISE EXCEPTION 'You can put back at most what you received'; END IF;
    UPDATE return_items SET quantity_received = v_recv, restocked = v_restock,
           condition_note = nullif(btrim(e->>'note'),'') WHERE id = ri.id;
    IF v_restock > 0 THEN
      IF ri.offer_id IS NOT NULL THEN
        UPDATE supplier_offers SET stock_quantity = stock_quantity + v_restock, updated_at = now()
         WHERE id = ri.offer_id AND stock_quantity IS NOT NULL;
      ELSE
        UPDATE products SET stock_quantity = stock_quantity + v_restock
         WHERE id = ri.product_id AND vendor_id = r.seller_id AND stock_quantity IS NOT NULL;
      END IF;
    END IF;
  END LOOP;
  PERFORM set_config('app.stock_reason', '', true);
  PERFORM set_config('app.stock_note', '', true);

  UPDATE return_requests SET status = 'received', received_at = now(),
         picked_up_at = coalesce(picked_up_at, now()), updated_at = now() WHERE id = p_id;
  INSERT INTO notifications(user_id, title, message, type)
  VALUES (r.buyer_id, 'Return update', format('The supplier received the items for return %s.', r.return_number), 'return');
END $$;

REVOKE ALL ON FUNCTION public.returnable_lines(uuid), public.request_return(uuid, jsonb, text, text, text, text[]),
       public.cancel_return(uuid), public.update_return(uuid, text, text, text, numeric, text),
       public.receive_return(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.returnable_lines(uuid), public.request_return(uuid, jsonb, text, text, text, text[]),
      public.cancel_return(uuid), public.update_return(uuid, text, text, text, numeric, text),
      public.receive_return(uuid, jsonb) TO authenticated;
