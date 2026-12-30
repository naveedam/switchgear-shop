-- Undo Phase 6b/6c (warranty and service requests).
DROP FUNCTION IF EXISTS public.update_service(uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.request_service(uuid, uuid, text, text, text, text, text, date);
DROP FUNCTION IF EXISTS public.set_warranty_months(uuid, uuid, int);
DROP FUNCTION IF EXISTS public.register_warranty(uuid, text[], int);
DROP FUNCTION IF EXISTS public.warranty_lines(uuid);
DROP TABLE IF EXISTS public.product_service_requests;
DROP TABLE IF EXISTS public.warranties;
DROP SEQUENCE IF EXISTS public.service_number_seq;
DROP SEQUENCE IF EXISTS public.warranty_number_seq;
DROP FUNCTION IF EXISTS public.my_stock();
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

REVOKE ALL ON FUNCTION public.my_stock() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_stock() TO authenticated;
ALTER TABLE public.supplier_offers DROP COLUMN IF EXISTS warranty_months;
ALTER TABLE public.products DROP COLUMN IF EXISTS warranty_months;
