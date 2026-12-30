-- Undo Phase 4b (bulk upload). Uploaded rows that were already approved stay as products.
DROP FUNCTION IF EXISTS public.pending_batches();
DROP FUNCTION IF EXISTS public.review_batch(uuid, text);
DROP FUNCTION IF EXISTS public.bulk_submit_products(uuid, jsonb, text, boolean);
DROP INDEX IF EXISTS public.product_submissions_batch_idx;
ALTER TABLE public.product_submissions DROP COLUMN IF EXISTS batch_row, DROP COLUMN IF EXISTS batch_id;
DROP TABLE IF EXISTS public.submission_batches;
