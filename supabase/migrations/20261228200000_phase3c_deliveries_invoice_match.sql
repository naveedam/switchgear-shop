-- ============================================================================
-- Phase 3c — Partial deliveries (shipments), buyer goods receipt and
--            three-way match (ordered / received / invoiced)   (ADDITIVE)
-- The existing seller_orders status flow (accepted → shipped → delivered) is
-- kept: it moves to "shipped" when everything is dispatched and to
-- "delivered" when the buyer has received every line in full.
-- Undo: supabase/rollback/phase3c_undo.sql
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.shipment_number_seq;

CREATE TABLE IF NOT EXISTS public.shipments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_number  text NOT NULL UNIQUE,
  seller_order_id  uuid NOT NULL REFERENCES public.seller_orders(id) ON DELETE CASCADE,
  seller_id        uuid NOT NULL,
  carrier_name     text,
  tracking_number  text,
  tracking_url     text,
  eway_bill_number text CHECK (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$'),
  dispatched_at    timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','received','received_with_issues')),
  received_at      timestamptz,
  received_by      uuid,
  receipt_note     text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shipments_seller_order_idx ON public.shipments(seller_order_id);

CREATE TABLE IF NOT EXISTS public.shipment_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id       uuid NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
  order_item_id     uuid NOT NULL REFERENCES public.order_items(id),
  quantity          numeric NOT NULL CHECK (quantity > 0),
  quantity_received numeric CHECK (quantity_received IS NULL OR quantity_received >= 0),
  quantity_damaged  numeric NOT NULL DEFAULT 0 CHECK (quantity_damaged >= 0),
  remark            text,
  UNIQUE (shipment_id, order_item_id)
);

ALTER TABLE public.shipments      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_items ENABLE ROW LEVEL SECURITY;

-- Who is party to a seller order: its seller, its buyer (or the buyer's
-- organisation members with orders.view), platform admins.
CREATE OR REPLACE FUNCTION public.is_party_to_seller_order(p_so uuid, p_as text DEFAULT 'any')
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_platform_admin() OR EXISTS (
    SELECT 1 FROM seller_orders so JOIN orders o ON o.id = so.order_id
    WHERE so.id = p_so AND (
      (p_as IN ('any','seller') AND so.seller_id = auth.uid())
      OR (p_as IN ('any','buyer') AND (o.buyer_id = auth.uid()
          OR EXISTS (SELECT 1 FROM organisation_members m WHERE m.user_id = o.buyer_id AND m.status = 'active'
                     AND m.role_code IN ('owner','platform_admin')
                     AND public.has_permission(m.organisation_id, 'orders.view'))))));
$$;

DROP POLICY IF EXISTS "parties read shipments" ON public.shipments;
CREATE POLICY "parties read shipments" ON public.shipments FOR SELECT USING (public.is_party_to_seller_order(seller_order_id));
DROP POLICY IF EXISTS "parties read shipment items" ON public.shipment_items;
CREATE POLICY "parties read shipment items" ON public.shipment_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.shipments s WHERE s.id = shipment_id AND public.is_party_to_seller_order(s.seller_order_id)));
GRANT SELECT ON public.shipments, public.shipment_items TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.shipments, public.shipment_items FROM anon, authenticated;
REVOKE ALL ON public.shipments, public.shipment_items FROM anon;

-- --------------------------------------------- per-line quantities view
CREATE OR REPLACE FUNCTION public.seller_order_lines(p_so uuid)
RETURNS TABLE (order_item_id uuid, product_id uuid, product_name text, ordered numeric, unit_price numeric,
               dispatched numeric, received numeric, damaged numeric, in_transit numeric, to_dispatch numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_party_to_seller_order(p_so) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT oi.id, oi.product_id, coalesce(p.name, 'Item'), oi.quantity::numeric, oi.unit_price,
         coalesce(sum(si.quantity), 0),
         coalesce(sum(si.quantity_received), 0),
         coalesce(sum(si.quantity_damaged), 0),
         coalesce(sum(si.quantity) FILTER (WHERE s.status = 'in_transit'), 0),
         greatest(oi.quantity - coalesce(sum(si.quantity - si.quantity_damaged), 0), 0)   -- damaged units can be re-sent
  FROM order_items oi
  LEFT JOIN products p ON p.id = oi.product_id
  LEFT JOIN shipment_items si ON si.order_item_id = oi.id
  LEFT JOIN shipments s ON s.id = si.shipment_id
  WHERE oi.seller_order_id = p_so
  GROUP BY oi.id, p.name
  ORDER BY coalesce(p.name, 'Item');
END $$;

-- ------------------------------------------------------- seller: dispatch
-- p_items: [{"order_item_id": "...", "quantity": 4}, ...]
CREATE OR REPLACE FUNCTION public.create_shipment(p_so uuid, p_items jsonb, p_carrier text DEFAULT NULL,
                                                  p_tracking text DEFAULT NULL, p_tracking_url text DEFAULT NULL,
                                                  p_eway text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE so record; v_id uuid; it jsonb; v_left numeric; v_qty numeric; v_no text; v_all boolean;
BEGIN
  SELECT * INTO so FROM seller_orders WHERE id = p_so FOR UPDATE;
  IF so.id IS NULL OR so.seller_id <> auth.uid() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF so.status NOT IN ('accepted','processing','shipped') THEN
    RAISE EXCEPTION 'Accept the order before dispatching (status is %)', so.status;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;

  v_no := 'SHP-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYMM') || '-' || lpad(nextval('shipment_number_seq')::text, 5, '0');
  INSERT INTO shipments(shipment_number, seller_order_id, seller_id, carrier_name, tracking_number, tracking_url, eway_bill_number)
  VALUES (v_no, p_so, so.seller_id, nullif(btrim(p_carrier),''), nullif(btrim(p_tracking),''), nullif(btrim(p_tracking_url),''),
          nullif(regexp_replace(coalesce(p_eway,''), '\s', '', 'g'),''))
  RETURNING id INTO v_id;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (it->>'quantity')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 THEN CONTINUE; END IF;
    SELECT oi.quantity - coalesce((SELECT sum(si.quantity - si.quantity_damaged) FROM shipment_items si WHERE si.order_item_id = oi.id), 0)
      INTO v_left FROM order_items oi WHERE oi.id = (it->>'order_item_id')::uuid AND oi.seller_order_id = p_so;
    IF v_left IS NULL THEN RAISE EXCEPTION 'Item isn''t on this order'; END IF;
    IF v_qty > v_left THEN RAISE EXCEPTION 'Only % left to dispatch on one of the items', v_left; END IF;
    INSERT INTO shipment_items(shipment_id, order_item_id, quantity) VALUES (v_id, (it->>'order_item_id')::uuid, v_qty);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM shipment_items WHERE shipment_id = v_id) THEN RAISE EXCEPTION 'Add at least one item'; END IF;

  SELECT bool_and(oi.quantity <= coalesce((SELECT sum(si.quantity - si.quantity_damaged) FROM shipment_items si WHERE si.order_item_id = oi.id), 0))
    INTO v_all FROM order_items oi WHERE oi.seller_order_id = p_so;
  UPDATE seller_orders SET
    status = CASE WHEN v_all THEN 'shipped' ELSE status END,
    shipped_at = CASE WHEN v_all THEN coalesce(shipped_at, now()) ELSE shipped_at END,
    carrier_name = coalesce(nullif(btrim(p_carrier),''), carrier_name),
    tracking_number = coalesce(nullif(btrim(p_tracking),''), tracking_number),
    tracking_url = coalesce(nullif(btrim(p_tracking_url),''), tracking_url),
    eway_bill_number = coalesce(nullif(regexp_replace(coalesce(p_eway,''), '\s', '', 'g'),''), eway_bill_number),
    updated_at = now()
  WHERE id = p_so;
  RETURN v_id;
END $$;

-- -------------------------------------------------------- buyer: receive
-- p_lines: [{"shipment_item_id": "...", "received": 4, "damaged": 0, "remark": ""}, ...]
CREATE OR REPLACE FUNCTION public.confirm_receipt(p_shipment uuid, p_lines jsonb, p_note text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record; ln jsonb; si record; v_rec numeric; v_dmg numeric; v_issue boolean := false; v_full boolean;
BEGIN
  SELECT * INTO s FROM shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL OR NOT public.is_party_to_seller_order(s.seller_order_id, 'buyer') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF s.status <> 'in_transit' THEN RAISE EXCEPTION 'This delivery was already received'; END IF;

  FOR si IN SELECT * FROM shipment_items WHERE shipment_id = p_shipment LOOP
    SELECT x INTO ln FROM jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) x WHERE (x->>'shipment_item_id')::uuid = si.id;
    v_rec := coalesce((ln->>'received')::numeric, si.quantity);     -- default: everything arrived
    v_dmg := coalesce((ln->>'damaged')::numeric, 0);
    IF v_rec < 0 OR v_dmg < 0 OR v_rec + v_dmg > si.quantity THEN
      RAISE EXCEPTION 'Received plus damaged can''t be more than the % dispatched', si.quantity;
    END IF;
    IF v_rec < si.quantity OR v_dmg > 0 THEN v_issue := true; END IF;
    UPDATE shipment_items SET quantity_received = v_rec, quantity_damaged = v_dmg, remark = nullif(btrim(ln->>'remark'),'')
     WHERE id = si.id;
  END LOOP;

  UPDATE shipments SET status = CASE WHEN v_issue THEN 'received_with_issues' ELSE 'received' END,
         received_at = now(), received_by = auth.uid(), receipt_note = nullif(btrim(p_note),'') WHERE id = p_shipment;

  -- every ordered line received in full (good units) → seller order delivered
  SELECT bool_and(oi.quantity <= coalesce((SELECT sum(x.quantity_received) FROM shipment_items x WHERE x.order_item_id = oi.id), 0))
    INTO v_full FROM order_items oi WHERE oi.seller_order_id = s.seller_order_id;
  IF v_full THEN
    UPDATE seller_orders SET status = 'delivered', delivered_at = coalesce(delivered_at, now()), updated_at = now()
     WHERE id = s.seller_order_id AND status <> 'delivered';
  END IF;
  RETURN CASE WHEN v_issue THEN 'received_with_issues' ELSE 'received' END;
END $$;

-- ------------------------------------------------- three-way match
-- Ordered (PO/order) vs received (goods receipts) vs invoiced (GST invoices
-- raised by the seller for this order), line by line.
CREATE OR REPLACE FUNCTION public.invoice_match(p_so uuid)
RETURNS TABLE (order_item_id uuid, product_name text, ordered numeric, received numeric, invoiced numeric,
               po_unit_price numeric, invoice_unit_price numeric, issue text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE so record;
BEGIN
  IF NOT public.is_party_to_seller_order(p_so) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO so FROM seller_orders WHERE id = p_so;
  RETURN QUERY
  WITH inv AS (
    SELECT ii.product_id, sum(ii.quantity) AS qty,
           round(sum(ii.unit_price * ii.quantity) / nullif(sum(ii.quantity), 0), 2) AS price
    FROM invoices i JOIN invoice_items ii ON ii.invoice_id = i.id
    WHERE i.order_id = so.order_id AND i.seller_id = so.seller_id AND coalesce(i.status,'') <> 'cancelled'
    GROUP BY ii.product_id
  ), lines AS (
    SELECT oi.id, coalesce(p.name, 'Item') AS pname, oi.product_id, oi.quantity::numeric AS ordered, oi.unit_price,
           coalesce((SELECT sum(x.quantity_received) FROM shipment_items x WHERE x.order_item_id = oi.id), 0) AS received
    FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id
    WHERE oi.seller_order_id = p_so
  )
  SELECT l.id, l.pname, l.ordered, l.received, coalesce(inv.qty, 0), l.unit_price, inv.price,
         CASE
           WHEN inv.qty IS NULL THEN 'Not invoiced yet'
           WHEN inv.qty > l.ordered THEN 'Invoiced more than ordered'
           WHEN inv.qty > l.received AND l.received > 0 THEN 'Invoiced more than received'
           WHEN inv.qty > l.received THEN 'Invoiced before delivery'
           WHEN abs(inv.price - l.unit_price) > 0.01 * greatest(l.unit_price, 1) THEN 'Price differs from the order'
           WHEN inv.qty < l.ordered THEN 'Partly invoiced'
           ELSE NULL
         END
  FROM lines l LEFT JOIN inv ON inv.product_id IS NOT DISTINCT FROM l.product_id
  ORDER BY l.pname;
END $$;

GRANT EXECUTE ON FUNCTION public.seller_order_lines(uuid), public.create_shipment(uuid, jsonb, text, text, text, text),
      public.confirm_receipt(uuid, jsonb, text), public.invoice_match(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.is_party_to_seller_order(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_party_to_seller_order(uuid, text) TO authenticated;
