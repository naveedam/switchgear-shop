-- Undo Phase 7a (reports and brand service contacts).
DROP FUNCTION IF EXISTS public.platform_analytics(int);
DROP FUNCTION IF EXISTS public.seller_analytics(int);
DROP FUNCTION IF EXISTS public.buyer_analytics(int);
DROP FUNCTION IF EXISTS public.analytics_buyer_scope();
DROP FUNCTION IF EXISTS public.product_trade(uuid);
DROP FUNCTION IF EXISTS public.admin_set_brand_service(uuid, jsonb);
DROP FUNCTION IF EXISTS public.brand_service_for(uuid);
ALTER TABLE public.brands DROP COLUMN IF EXISTS service_note, DROP COLUMN IF EXISTS service_hours,
  DROP COLUMN IF EXISTS service_url, DROP COLUMN IF EXISTS service_email, DROP COLUMN IF EXISTS service_phone;
