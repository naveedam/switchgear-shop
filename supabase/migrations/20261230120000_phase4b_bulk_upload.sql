-- ============================================================================
-- Phase 4b — Bulk product upload per category  (ADDITIVE)
--   Suppliers upload many new products for one category from an Excel sheet.
--   Every row still goes through admin review (product_submissions).
-- Undo: supabase/rollback/phase4b_undo.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.submission_batches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id  uuid NOT NULL REFERENCES public.companies(id),
  category_id  uuid NOT NULL REFERENCES public.catalog_categories(id),
  file_name    text,
  row_count    int NOT NULL DEFAULT 0,
  accepted     int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS submission_batches_supplier_idx ON public.submission_batches(supplier_id, created_at DESC);

ALTER TABLE public.product_submissions
  ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES public.submission_batches(id),
  ADD COLUMN IF NOT EXISTS batch_row int;
CREATE INDEX IF NOT EXISTS product_submissions_batch_idx ON public.product_submissions(batch_id);

ALTER TABLE public.submission_batches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "supplier reads own batches" ON public.submission_batches;
CREATE POLICY "supplier reads own batches" ON public.submission_batches FOR SELECT
  USING (supplier_id = auth.uid() OR public.is_platform_admin());
-- Written only through the functions below.
REVOKE ALL ON public.submission_batches FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.submission_batches FROM authenticated;
GRANT SELECT ON public.submission_batches TO authenticated;

-- ---------------------------------------------------------------- upload
-- p_rows: [{ name, brand_name, model_number, description, hsn_code, gst_rate, price,
--            stock_quantity, min_order_quantity, lead_time_days, dispatch_city,
--            image_urls: [..], specs: {code: value} }]
-- p_dry_run = true checks every row and saves nothing.
-- Valid rows are saved as pending submissions; invalid rows are reported and skipped.
CREATE OR REPLACE FUNCTION public.bulk_submit_products(p_category uuid, p_rows jsonb,
                                                       p_file_name text DEFAULT NULL, p_dry_run boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r jsonb; i int := 0; problems text[]; results jsonb := '[]'::jsonb; ok_count int := 0;
  v_batch uuid; v_key text; seen text[] := '{}'; v_num text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = auth.uid() AND c.status = 'active'
                 AND (c.role = 'seller' OR c.is_vendor)) THEN
    RAISE EXCEPTION 'Only approved suppliers can submit products' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM catalog_categories WHERE id = p_category AND deleted_at IS NULL AND status = 'active') THEN
    RAISE EXCEPTION 'Choose a category';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'The sheet has no product rows';
  END IF;
  IF jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'Upload at most 500 products at a time (this sheet has %)', jsonb_array_length(p_rows);
  END IF;

  IF NOT p_dry_run THEN
    INSERT INTO submission_batches(supplier_id, category_id, file_name, row_count)
    VALUES (auth.uid(), p_category, left(p_file_name, 200), jsonb_array_length(p_rows)) RETURNING id INTO v_batch;
  END IF;

  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    problems := '{}';
    IF length(btrim(coalesce(r->>'name',''))) NOT BETWEEN 3 AND 200 THEN
      problems := problems || 'Product name must be 3 to 200 characters'::text;
    END IF;
    v_num := btrim(coalesce(r->>'price',''));
    IF v_num !~ '^\d+(\.\d+)?$' OR v_num::numeric <= 0 THEN problems := problems || 'Price must be a number above 0'::text; END IF;
    IF nullif(btrim(r->>'hsn_code'),'') IS NOT NULL AND btrim(r->>'hsn_code') !~ '^[0-9]{4,8}$' THEN
      problems := problems || 'HSN code must be 4 to 8 digits'::text;
    END IF;
    v_num := nullif(btrim(r->>'gst_rate'),'');
    IF v_num IS NOT NULL AND (v_num !~ '^\d+(\.\d+)?$' OR v_num::numeric NOT IN (0, 0.25, 3, 5, 12, 18, 28)) THEN
      problems := problems || 'GST % must be 0, 3, 5, 12, 18 or 28'::text;
    END IF;
    v_num := nullif(btrim(r->>'stock_quantity'),'');
    IF v_num IS NOT NULL AND v_num !~ '^\d+$' THEN problems := problems || 'Stock must be a whole number'::text; END IF;
    v_num := nullif(btrim(r->>'min_order_quantity'),'');
    IF v_num IS NOT NULL AND (v_num !~ '^\d+$' OR v_num::int < 1) THEN problems := problems || 'Minimum order must be 1 or more'::text; END IF;
    v_num := nullif(btrim(r->>'lead_time_days'),'');
    IF v_num IS NOT NULL AND (v_num !~ '^\d+$' OR v_num::int > 365) THEN problems := problems || 'Lead time must be 0 to 365 days'::text; END IF;

    problems := problems || public.validate_specs(p_category, coalesce(r->'specs','{}'::jsonb));

    -- duplicates: same brand + model twice in this sheet, or already waiting for review
    IF nullif(btrim(r->>'model_number'),'') IS NOT NULL THEN
      v_key := lower(coalesce(btrim(r->>'brand_name'),'')) || '|' || lower(btrim(r->>'model_number'));
      IF v_key = ANY(seen) THEN
        problems := problems || 'Same brand and model appears earlier in this sheet'::text;
      ELSIF EXISTS (SELECT 1 FROM product_submissions s WHERE s.supplier_id = auth.uid() AND s.status = 'pending'
                      AND lower(coalesce(s.brand_name,'')) = split_part(v_key,'|',1)
                      AND lower(s.model_number) = split_part(v_key,'|',2)) THEN
        problems := problems || 'You already have this brand and model waiting for review'::text;
      END IF;
      seen := seen || v_key;
    END IF;

    IF coalesce(array_length(problems,1),0) = 0 THEN
      ok_count := ok_count + 1;
      IF NOT p_dry_run THEN
        INSERT INTO product_submissions(supplier_id, category_id, name, brand_name, model_number, description, hsn_code,
                                        gst_rate, specs, price, stock_quantity, min_order_quantity, lead_time_days,
                                        dispatch_city, image_urls, batch_id, batch_row)
        VALUES (auth.uid(), p_category, btrim(r->>'name'), nullif(btrim(r->>'brand_name'),''),
                nullif(btrim(r->>'model_number'),''), nullif(btrim(r->>'description'),''),
                nullif(btrim(r->>'hsn_code'),''), nullif(btrim(r->>'gst_rate'),'')::numeric,
                coalesce(r->'specs','{}'::jsonb), btrim(r->>'price')::numeric,
                nullif(btrim(r->>'stock_quantity'),'')::int,
                coalesce(nullif(btrim(r->>'min_order_quantity'),'')::int, 1),
                nullif(btrim(r->>'lead_time_days'),'')::int, nullif(btrim(r->>'dispatch_city'),''),
                CASE WHEN jsonb_typeof(r->'image_urls') = 'array'
                     THEN ARRAY(SELECT x FROM jsonb_array_elements_text(r->'image_urls') x WHERE x ~ '^https://')
                     ELSE '{}' END,
                v_batch, i);
      END IF;
    END IF;
    results := results || jsonb_build_object('row', i, 'ok', coalesce(array_length(problems,1),0) = 0,
                                             'problems', to_jsonb(problems));
  END LOOP;

  IF NOT p_dry_run THEN
    UPDATE submission_batches SET accepted = ok_count WHERE id = v_batch;
  END IF;
  RETURN jsonb_build_object('batch_id', v_batch, 'total', i, 'accepted', ok_count,
                            'rejected', i - ok_count, 'rows', results);
END $$;

-- ------------------------------------------------- admin: approve a batch
-- Approves every pending row of a batch. A row that fails is left pending and reported.
CREATE OR REPLACE FUNCTION public.review_batch(p_batch uuid, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record; n int := 0; failed jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Administrators only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR s IN SELECT id, name FROM product_submissions WHERE batch_id = p_batch AND status = 'pending' ORDER BY batch_row LOOP
    BEGIN
      PERFORM public.review_submission(s.id, true, p_note);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      failed := failed || jsonb_build_object('id', s.id, 'name', s.name, 'error', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('approved', n, 'failed', failed);
END $$;

-- ------------------------------------------- admin: list batches waiting
CREATE OR REPLACE FUNCTION public.pending_batches()
RETURNS TABLE (batch_id uuid, supplier text, category text, file_name text, created_at timestamptz, pending bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.id, c.name, cc.name, b.file_name, b.created_at, count(s.id)
  FROM submission_batches b
  JOIN companies c ON c.id = b.supplier_id
  JOIN catalog_categories cc ON cc.id = b.category_id
  JOIN product_submissions s ON s.batch_id = b.id AND s.status = 'pending'
  WHERE public.is_platform_admin()
  GROUP BY b.id, c.name, cc.name
  ORDER BY b.created_at;
$$;

REVOKE ALL ON FUNCTION public.bulk_submit_products(uuid, jsonb, text, boolean), public.review_batch(uuid, text),
       public.pending_batches() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_submit_products(uuid, jsonb, text, boolean), public.review_batch(uuid, text),
      public.pending_batches() TO authenticated;
