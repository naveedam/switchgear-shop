-- ============================================================================
-- Phase 3a — Purchase orders with approval limits  (ADDITIVE)
--
-- Accepting quotes now raises a purchase order. If the buyer's organisation
-- has an approval limit and the PO total is above it, the PO waits for a
-- second person with po.approve. Otherwise it is issued at once and becomes
-- an order exactly as before.
-- Undo: supabase/rollback/phase3a_undo.sql
-- ============================================================================

ALTER TABLE public.organisations ADD COLUMN IF NOT EXISTS po_approval_limit numeric(14,2)
  CHECK (po_approval_limit IS NULL OR po_approval_limit >= 0);

ALTER TABLE public.rfqs ADD COLUMN IF NOT EXISTS organisation_id uuid REFERENCES public.organisations(id);
UPDATE public.rfqs r SET organisation_id = r.buyer_id
 WHERE r.organisation_id IS NULL AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = r.buyer_id);

CREATE SEQUENCE IF NOT EXISTS public.po_number_seq;

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number       text NOT NULL UNIQUE,
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  rfq_id          uuid REFERENCES public.rfqs(id),
  project_id      uuid REFERENCES public.projects(id),
  site_id         uuid REFERENCES public.sites(id),
  created_by      uuid NOT NULL,
  status          text NOT NULL DEFAULT 'pending_approval'
                  CHECK (status IN ('pending_approval','approved','rejected','issued','cancelled')),
  subtotal        numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount      numeric(14,2) NOT NULL DEFAULT 0,
  total_amount    numeric(14,2) NOT NULL DEFAULT 0,
  approval_limit  numeric(14,2),           -- the limit in force when raised
  notes           text,
  required_by     date,
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text,
  order_id        uuid REFERENCES public.orders(id),
  issued_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_orders_org_idx ON public.purchase_orders(organisation_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id          uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  quote_item_id  uuid NOT NULL REFERENCES public.seller_quote_items(id),
  quote_id       uuid NOT NULL REFERENCES public.seller_quotes(id),
  seller_id      uuid NOT NULL,
  product_id     uuid,
  description    text,
  quantity       numeric NOT NULL CHECK (quantity > 0),
  unit_price     numeric(14,2) NOT NULL,
  tax_amount     numeric(14,2) NOT NULL DEFAULT 0,
  total_price    numeric(14,2) NOT NULL,
  UNIQUE (po_id, quote_item_id)
);

ALTER TABLE public.purchase_orders      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org reads POs" ON public.purchase_orders;
CREATE POLICY "org reads POs" ON public.purchase_orders FOR SELECT
  USING (created_by = auth.uid() OR public.has_permission(organisation_id, 'orders.view')
         OR public.has_permission(organisation_id, 'po.approve'));
DROP POLICY IF EXISTS "org reads PO items" ON public.purchase_order_items;
CREATE POLICY "org reads PO items" ON public.purchase_order_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.purchase_orders p WHERE p.id = po_id
                 AND (p.created_by = auth.uid() OR public.has_permission(p.organisation_id, 'orders.view')
                      OR public.has_permission(p.organisation_id, 'po.approve'))));
GRANT SELECT ON public.purchase_orders, public.purchase_order_items TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.purchase_orders, public.purchase_order_items FROM anon, authenticated;
REVOKE ALL ON public.purchase_orders, public.purchase_order_items FROM anon;

-- ------------------------------------------------- internal: PO -> order
-- Not callable from the app; used by raise_po and approve_po.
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

  FOR r IN SELECT seller_id, min(quote_id::text)::uuid AS quote_id, sum(total_price) AS total, sum(tax_amount) AS tax
           FROM purchase_order_items WHERE po_id = p_po GROUP BY seller_id LOOP
    INSERT INTO seller_orders (order_id, seller_id, rfq_id, quote_id, status, subtotal, tax_amount, total_amount)
    VALUES (v_order, r.seller_id, po.rfq_id, r.quote_id, 'pending', r.total - r.tax, r.tax, r.total)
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

-- --------------------------------------------------------------- raise PO
CREATE OR REPLACE FUNCTION public.raise_po(p_rfq_id uuid, p_quote_item_ids uuid[], p_notes text DEFAULT NULL,
                                           p_required_by date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rfq record; v_org uuid; v_limit numeric; v_po uuid; v_no text; v_total numeric; v_tax numeric;
        v_status text; v_order uuid; v_project uuid; v_site uuid; v_n int;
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
  SELECT id, site_id INTO v_project, v_site FROM projects WHERE rfq_id = p_rfq_id LIMIT 1;
  SELECT po_approval_limit INTO v_limit FROM organisations WHERE id = v_org;
  v_status := CASE WHEN v_limit IS NOT NULL AND v_total > v_limit THEN 'pending_approval' ELSE 'approved' END;
  v_no := 'PO-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('po_number_seq')::text, 5, '0');

  INSERT INTO purchase_orders(po_number, organisation_id, rfq_id, project_id, site_id, created_by, status,
                              subtotal, tax_amount, total_amount, approval_limit, notes, required_by)
  VALUES (v_no, v_org, p_rfq_id, v_project, v_site, auth.uid(), v_status,
          v_total - v_tax, v_tax, v_total, v_limit, nullif(btrim(p_notes),''), p_required_by)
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

-- -------------------------------------------------------- approve / reject
CREATE OR REPLACE FUNCTION public.decide_po(p_po uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po record; v_order uuid;
BEGIN
  SELECT * INTO po FROM purchase_orders WHERE id = p_po FOR UPDATE;
  IF po.id IS NULL THEN RAISE EXCEPTION 'PO not found'; END IF;
  IF NOT public.has_permission(po.organisation_id, 'po.approve') THEN
    RAISE EXCEPTION 'You can''t approve purchase orders for this company' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF po.created_by = auth.uid() AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Someone other than the person who raised it must approve this PO' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF po.status <> 'pending_approval' THEN RAISE EXCEPTION 'PO % is already %', po.po_number, replace(po.status,'_',' '); END IF;
  IF NOT p_approve AND coalesce(btrim(p_note),'') = '' THEN RAISE EXCEPTION 'Say why it''s rejected'; END IF;

  UPDATE purchase_orders SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note),''), updated_at = now()
   WHERE id = p_po;
  PERFORM org_log(po.organisation_id, CASE WHEN p_approve THEN 'po.approved' ELSE 'po.rejected' END, po.po_number,
                  jsonb_build_object('note', p_note));
  IF p_approve THEN v_order := public._issue_po(p_po); END IF;
  RETURN jsonb_build_object('status', CASE WHEN p_approve THEN 'issued' ELSE 'rejected' END, 'order_id', v_order);
END $$;

CREATE OR REPLACE FUNCTION public.cancel_po(p_po uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po record;
BEGIN
  SELECT * INTO po FROM purchase_orders WHERE id = p_po FOR UPDATE;
  IF po.id IS NULL OR NOT (po.created_by = auth.uid() OR public.has_permission(po.organisation_id, 'po.approve')) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF po.status <> 'pending_approval' THEN RAISE EXCEPTION 'Only POs waiting for approval can be cancelled'; END IF;
  UPDATE purchase_orders SET status = 'cancelled', updated_at = now() WHERE id = p_po;
  PERFORM org_log(po.organisation_id, 'po.cancelled', po.po_number, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.set_po_approval_limit(p_org uuid, p_limit numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_permission(p_org, 'org.manage') THEN
    RAISE EXCEPTION 'Only the owner or an administrator can change approval rules' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_limit IS NOT NULL AND p_limit < 0 THEN RAISE EXCEPTION 'Limit can''t be negative'; END IF;
  UPDATE organisations SET po_approval_limit = p_limit, updated_at = now() WHERE id = p_org;
  PERFORM org_log(p_org, 'po.limit_changed', NULL, jsonb_build_object('limit', p_limit));
END $$;

-- The old entry point now goes through the same approval rules.
CREATE OR REPLACE FUNCTION public.accept_quote_items(p_rfq_id uuid, p_quote_item_ids uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  r := public.raise_po(p_rfq_id, p_quote_item_ids);
  IF r->>'order_id' IS NULL THEN
    RAISE EXCEPTION 'Purchase order % needs approval before it becomes an order', r->>'po_number';
  END IF;
  RETURN (r->>'order_id')::uuid;
END $$;

GRANT EXECUTE ON FUNCTION public.raise_po(uuid, uuid[], text, date), public.decide_po(uuid, boolean, text),
      public.cancel_po(uuid), public.set_po_approval_limit(uuid, numeric) TO authenticated;
