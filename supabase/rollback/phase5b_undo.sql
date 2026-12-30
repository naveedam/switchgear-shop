-- Undo Phase 5b (inventory). Stock figures themselves are not changed.
DROP TRIGGER IF EXISTS products_log_stock ON public.products;
DROP TRIGGER IF EXISTS supplier_offers_log_stock ON public.supplier_offers;
DROP FUNCTION IF EXISTS public.set_low_stock_alert(uuid, uuid, int);
DROP FUNCTION IF EXISTS public.adjust_stock(uuid, uuid, text, int, text, text);
DROP FUNCTION IF EXISTS public.my_stock();
DROP FUNCTION IF EXISTS public.log_stock_change();
DROP TABLE IF EXISTS public.stock_movements;
ALTER TABLE public.supplier_offers DROP COLUMN IF EXISTS low_stock_threshold;
ALTER TABLE public.products DROP COLUMN IF EXISTS low_stock_threshold;
