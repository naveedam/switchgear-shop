-- Phase 3b UNDO — removes deadlines/revisions/comparison and restores the 3a PO functions.
BEGIN;
DROP TRIGGER IF EXISTS trg_guard_quote_deadline ON public.seller_quotes;
DROP FUNCTION IF EXISTS public.guard_quote_deadline();
DROP FUNCTION IF EXISTS public.compare_quote_totals(uuid);
DROP FUNCTION IF EXISTS public.compare_quotes(uuid);
DROP FUNCTION IF EXISTS public.reopen_quote(uuid);
DROP FUNCTION IF EXISTS public.request_quote_revision(uuid, text);
DROP FUNCTION IF EXISTS public.invite_suppliers(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.search_suppliers(text, uuid);
DROP FUNCTION IF EXISTS public.set_rfq_deadline(uuid, timestamptz);
DROP TABLE IF EXISTS public.seller_quote_revisions;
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


DROP FUNCTION IF EXISTS public.po_freight_for(uuid[]);
DROP FUNCTION IF EXISTS public.can_manage_rfq(uuid);
ALTER TABLE public.purchase_orders DROP COLUMN IF EXISTS freight_amount;
ALTER TABLE public.seller_quotes DROP COLUMN IF EXISTS revision_requested_at, DROP COLUMN IF EXISTS revision_requested_note,
  DROP COLUMN IF EXISTS revision_no, DROP COLUMN IF EXISTS freight_amount;
COMMIT;
