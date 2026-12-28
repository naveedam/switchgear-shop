-- Phase 4a UNDO — removes the browsing functions (no data is changed).
BEGIN;
DROP FUNCTION IF EXISTS public.category_info(uuid);
DROP FUNCTION IF EXISTS public.category_products(uuid, jsonb, text, text, int, int);
DROP FUNCTION IF EXISTS public.category_facets(uuid);
DROP FUNCTION IF EXISTS public.product_specs(uuid);
DROP FUNCTION IF EXISTS public.category_subtree(uuid);
DROP INDEX IF EXISTS public.supplier_offers_product_active_idx;
DROP INDEX IF EXISTS public.pav_product_idx;
COMMIT;
