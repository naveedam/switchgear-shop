-- Phase 2b UNDO — removes only what Phase 2b added. Products already approved stay in the catalogue.
BEGIN;
DROP FUNCTION IF EXISTS public.upsert_my_offer(uuid, numeric, int, int, int, text, text);
DROP FUNCTION IF EXISTS public.review_submission(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.withdraw_submission(uuid);
DROP FUNCTION IF EXISTS public.submit_product(jsonb);
DROP FUNCTION IF EXISTS public.validate_specs(uuid, jsonb);
DROP TABLE IF EXISTS public.product_submissions;
COMMIT;
