-- ============================================================================
-- Phase 5b — Inventory: stock log, low-stock alerts, adjustments with a reason
--   Every change to a stock figure (orders, cancellations, manual adjustments)
--   is logged by a trigger, so nothing in checkout had to change.  (ADDITIVE)
-- Undo: supabase/rollback/phase5b_undo.sql
-- ============================================================================

ALTER TABLE public.products        ADD COLUMN IF NOT EXISTS low_stock_threshold int CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0);
ALTER TABLE public.supplier_offers ADD COLUMN IF NOT EXISTS low_stock_threshold int CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id   uuid NOT NULL,
  product_id    uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  offer_id      uuid REFERENCES public.supplier_offers(id) ON DELETE CASCADE,  -- null = the product's own listing
  change        int NOT NULL,
  balance_after int,
  reason        text NOT NULL CHECK (reason IN ('received','sold','returned','damaged','correction','other')),
  note          text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_movements_item_idx ON public.stock_movements(product_id, offer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_supplier_idx ON public.stock_movements(supplier_id, created_at DESC);

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "supplier reads own stock log" ON public.stock_movements;
CREATE POLICY "supplier reads own stock log" ON public.stock_movements FOR SELECT
  USING (supplier_id = auth.uid() OR public.is_platform_admin());
REVOKE ALL ON public.stock_movements FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.stock_movements FROM authenticated;
GRANT SELECT ON public.stock_movements TO authenticated;

-- --------------------------------------------------- logging trigger
-- adjust_stock() sets app.stock_reason / app.stock_note for its own changes;
-- anything else that lowers stock is a sale, anything that raises it is a return/cancellation.
CREATE OR REPLACE FUNCTION public.log_stock_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_change int := coalesce(NEW.stock_quantity, 0) - coalesce(OLD.stock_quantity, 0);
  v_reason text := nullif(current_setting('app.stock_reason', true), '');
  v_supplier uuid; v_offer uuid; v_product uuid; v_threshold int; v_name text;
BEGIN
  IF NEW.stock_quantity IS NOT DISTINCT FROM OLD.stock_quantity THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'products' THEN
    v_supplier := NEW.vendor_id; v_offer := NULL; v_product := NEW.id; v_name := NEW.name;
  ELSE
    IF NEW.source = 'legacy_product' THEN RETURN NEW; END IF;   -- mirror of the product row, logged there
    v_supplier := NEW.supplier_id; v_offer := NEW.id; v_product := NEW.product_id;
    SELECT name INTO v_name FROM products WHERE id = v_product;
  END IF;
  IF v_supplier IS NULL THEN RETURN NEW; END IF;

  INSERT INTO stock_movements(supplier_id, product_id, offer_id, change, balance_after, reason, note, created_by)
  VALUES (v_supplier, v_product, v_offer,
          v_change, NEW.stock_quantity,
          coalesce(v_reason, CASE WHEN v_change < 0 THEN 'sold' ELSE 'returned' END),
          nullif(current_setting('app.stock_note', true), ''), auth.uid());

  -- alert once, when stock crosses below the threshold
  v_threshold := NEW.low_stock_threshold;
  IF v_threshold IS NOT NULL AND NEW.stock_quantity IS NOT NULL
     AND NEW.stock_quantity <= v_threshold AND coalesce(OLD.stock_quantity, v_threshold + 1) > v_threshold THEN
    INSERT INTO notifications(user_id, title, message, type)
    VALUES (v_supplier, 'Low stock: ' || v_name,
            format('%s is down to %s (alert level %s). Restock or pause the listing.', v_name, NEW.stock_quantity, v_threshold),
            'low_stock');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS products_log_stock ON public.products;
CREATE TRIGGER products_log_stock AFTER UPDATE OF stock_quantity ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.log_stock_change();
DROP TRIGGER IF EXISTS supplier_offers_log_stock ON public.supplier_offers;
CREATE TRIGGER supplier_offers_log_stock AFTER UPDATE OF stock_quantity ON public.supplier_offers
  FOR EACH ROW EXECUTE FUNCTION public.log_stock_change();

-- ------------------------------------------------ supplier: my stock
CREATE OR REPLACE FUNCTION public.my_stock()
RETURNS TABLE (product_id uuid, offer_id uuid, name text, model_number text, price numeric,
               stock_quantity int, low_stock_threshold int, is_low boolean, status text, last_change timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, NULL::uuid, p.name, p.model_number, p.price, p.stock_quantity, p.low_stock_threshold,
         p.stock_quantity IS NOT NULL AND p.stock_quantity <= coalesce(p.low_stock_threshold, 0),
         coalesce(p.status, 'active'),
         (SELECT max(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.offer_id IS NULL)
  FROM products p WHERE p.vendor_id = auth.uid()
  UNION ALL
  SELECT o.product_id, o.id, p.name, p.model_number, o.price, o.stock_quantity, o.low_stock_threshold,
         o.stock_quantity IS NOT NULL AND o.stock_quantity <= coalesce(o.low_stock_threshold, 0),
         o.status, (SELECT max(m.created_at) FROM stock_movements m WHERE m.offer_id = o.id)
  FROM supplier_offers o JOIN products p ON p.id = o.product_id
  WHERE o.supplier_id = auth.uid() AND o.source <> 'legacy_product' AND o.status <> 'archived'
  ORDER BY 8 DESC, 3;
$$;

-- ---------------------------------------------- supplier: adjust stock
-- p_mode 'add' | 'remove' | 'set'.  p_offer null = the product's own listing.
CREATE OR REPLACE FUNCTION public.adjust_stock(p_product uuid, p_offer uuid, p_mode text, p_qty int,
                                               p_reason text, p_note text DEFAULT NULL)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cur int; v_new int;
BEGIN
  IF p_mode NOT IN ('add','remove','set') THEN RAISE EXCEPTION 'Choose add, remove or set'; END IF;
  IF p_qty IS NULL OR p_qty < 0 OR p_qty > 10000000 THEN RAISE EXCEPTION 'Enter a quantity of 0 or more'; END IF;
  IF p_reason NOT IN ('received','returned','damaged','correction','other') THEN RAISE EXCEPTION 'Choose a reason'; END IF;
  IF p_reason IN ('correction','other') AND coalesce(btrim(p_note),'') = '' THEN
    RAISE EXCEPTION 'Add a note explaining the change';
  END IF;

  IF p_offer IS NULL THEN
    SELECT stock_quantity INTO v_cur FROM products WHERE id = p_product AND vendor_id = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not your product' USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSE
    SELECT stock_quantity INTO v_cur FROM supplier_offers
     WHERE id = p_offer AND product_id = p_product AND supplier_id = auth.uid() AND source <> 'legacy_product' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not your listing' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;

  v_new := CASE p_mode WHEN 'set' THEN p_qty WHEN 'add' THEN coalesce(v_cur,0) + p_qty ELSE coalesce(v_cur,0) - p_qty END;
  IF v_new < 0 THEN RAISE EXCEPTION 'Stock can''t go below 0 (you have %)', coalesce(v_cur,0); END IF;
  IF v_new = v_cur THEN RETURN v_new; END IF;

  PERFORM set_config('app.stock_reason', p_reason, true);
  PERFORM set_config('app.stock_note', coalesce(btrim(p_note),''), true);
  IF p_offer IS NULL THEN
    UPDATE products SET stock_quantity = v_new WHERE id = p_product;
  ELSE
    UPDATE supplier_offers SET stock_quantity = v_new, updated_at = now() WHERE id = p_offer;
  END IF;
  PERFORM set_config('app.stock_reason', '', true);
  PERFORM set_config('app.stock_note', '', true);
  RETURN v_new;
END $$;

CREATE OR REPLACE FUNCTION public.set_low_stock_alert(p_product uuid, p_offer uuid, p_threshold int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_threshold IS NOT NULL AND p_threshold < 0 THEN RAISE EXCEPTION 'Alert level must be 0 or more'; END IF;
  IF p_offer IS NULL THEN
    UPDATE products SET low_stock_threshold = p_threshold WHERE id = p_product AND vendor_id = auth.uid();
  ELSE
    UPDATE supplier_offers SET low_stock_threshold = p_threshold, updated_at = now()
     WHERE id = p_offer AND supplier_id = auth.uid();
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not your listing' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.my_stock(), public.adjust_stock(uuid, uuid, text, int, text, text),
       public.set_low_stock_alert(uuid, uuid, int), public.log_stock_change() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_stock(), public.adjust_stock(uuid, uuid, text, int, text, text),
      public.set_low_stock_alert(uuid, uuid, int) TO authenticated;
