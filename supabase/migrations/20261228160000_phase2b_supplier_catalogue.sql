-- ============================================================================
-- Phase 2b — Supplier catalogue: offers on existing products, spec-driven
--            new-product submissions with admin review  (ADDITIVE)
-- Undo: supabase/rollback/phase2b_undo.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.product_submissions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id        uuid NOT NULL REFERENCES public.companies(id),
  category_id        uuid NOT NULL REFERENCES public.catalog_categories(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 200),
  brand_name         text,
  model_number       text,
  description        text,
  hsn_code           text CHECK (hsn_code IS NULL OR hsn_code ~ '^[0-9]{4,8}$'),
  gst_rate           numeric CHECK (gst_rate IS NULL OR gst_rate IN (0, 0.25, 3, 5, 12, 18, 28)),
  specs              jsonb NOT NULL DEFAULT '{}'::jsonb,       -- { attribute_code: value }
  price              numeric(14,2) NOT NULL CHECK (price > 0),
  stock_quantity     int CHECK (stock_quantity IS NULL OR stock_quantity >= 0),
  min_order_quantity int NOT NULL DEFAULT 1 CHECK (min_order_quantity >= 1),
  lead_time_days     int CHECK (lead_time_days IS NULL OR lead_time_days BETWEEN 0 AND 365),
  dispatch_city      text,
  image_urls         text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')),
  review_note        text,
  reviewed_by        uuid,
  reviewed_at        timestamptz,
  product_id         uuid REFERENCES public.products(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_submissions_status_idx ON public.product_submissions(status, created_at);
CREATE INDEX IF NOT EXISTS product_submissions_supplier_idx ON public.product_submissions(supplier_id);

ALTER TABLE public.product_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "supplier reads own submissions" ON public.product_submissions;
CREATE POLICY "supplier reads own submissions" ON public.product_submissions FOR SELECT
  USING (supplier_id = auth.uid() OR public.is_platform_admin());
DROP POLICY IF EXISTS "admin manages submissions" ON public.product_submissions;
CREATE POLICY "admin manages submissions" ON public.product_submissions FOR ALL
  USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());
GRANT SELECT ON public.product_submissions TO authenticated;

-- ------------------------------------------------------------ validation
-- Checks spec values against the category's (inherited) specifications.
-- Returns a list of problems; empty means OK.
CREATE OR REPLACE FUNCTION public.validate_specs(p_category uuid, p_specs jsonb)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; v jsonb; problems text[] := '{}';
BEGIN
  FOR a IN SELECT * FROM public.get_category_attributes(p_category) LOOP
    v := p_specs -> a.code;
    IF v IS NULL OR jsonb_typeof(v) = 'null' OR (jsonb_typeof(v) = 'string' AND btrim(v #>> '{}') = '')
       OR (jsonb_typeof(v) = 'array' AND jsonb_array_length(v) = 0) THEN
      IF a.is_required THEN problems := problems || format('%s is required', a.label); END IF;
      CONTINUE;
    END IF;
    IF a.data_type = 'number' AND (v #>> '{}') !~ '^\s*-?\d+(\.\d+)?\s*$' THEN
      problems := problems || format('%s must be a number', a.label);
    ELSIF a.data_type = 'boolean' AND jsonb_typeof(v) <> 'boolean' THEN
      problems := problems || format('%s must be yes or no', a.label);
    ELSIF a.data_type = 'enum' AND a.allowed_values IS NOT NULL AND NOT ((v #>> '{}') = ANY(a.allowed_values)) THEN
      problems := problems || format('%s must be one of: %s', a.label, array_to_string(a.allowed_values, ', '));
    ELSIF a.data_type = 'multi_enum' THEN
      IF jsonb_typeof(v) <> 'array' OR (a.allowed_values IS NOT NULL AND EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(v) x WHERE NOT (x = ANY(a.allowed_values)))) THEN
        problems := problems || format('%s has a value that isn''t allowed', a.label);
      END IF;
    END IF;
  END LOOP;
  RETURN problems;
END $$;

-- -------------------------------------------------------------- submit
CREATE OR REPLACE FUNCTION public.submit_product(p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_cat uuid := (p->>'category_id')::uuid; problems text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = auth.uid() AND c.status = 'active'
                 AND (c.role = 'seller' OR c.is_vendor)) THEN
    RAISE EXCEPTION 'Only approved suppliers can submit products' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM catalog_categories WHERE id = v_cat AND deleted_at IS NULL AND status = 'active') THEN
    RAISE EXCEPTION 'Choose a category';
  END IF;
  problems := public.validate_specs(v_cat, coalesce(p->'specs', '{}'::jsonb));
  IF array_length(problems, 1) > 0 THEN
    RAISE EXCEPTION '%', array_to_string(problems, '; ') USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO product_submissions(supplier_id, category_id, name, brand_name, model_number, description, hsn_code,
                                  gst_rate, specs, price, stock_quantity, min_order_quantity, lead_time_days,
                                  dispatch_city, image_urls)
  VALUES (auth.uid(), v_cat, btrim(p->>'name'), nullif(btrim(p->>'brand_name'),''), nullif(btrim(p->>'model_number'),''),
          nullif(btrim(p->>'description'),''), nullif(btrim(p->>'hsn_code'),''), (p->>'gst_rate')::numeric,
          coalesce(p->'specs','{}'::jsonb), (p->>'price')::numeric, (p->>'stock_quantity')::int,
          coalesce((p->>'min_order_quantity')::int, 1), (p->>'lead_time_days')::int,
          nullif(btrim(p->>'dispatch_city'),''),
          coalesce(ARRAY(SELECT jsonb_array_elements_text(p->'image_urls')), '{}'))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.withdraw_submission(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE product_submissions SET status = 'withdrawn', updated_at = now()
  WHERE id = p_id AND supplier_id = auth.uid() AND status = 'pending';
$$;

-- ------------------------------------------------------------- review
CREATE OR REPLACE FUNCTION public.review_submission(p_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record; v_product uuid; v_brand uuid; v_enum text; a record; v jsonb; problems text[]; v_coltype text;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Administrators only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM product_submissions WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'pending' THEN RAISE EXCEPTION 'Submission is not pending'; END IF;

  IF NOT p_approve THEN
    IF coalesce(btrim(p_note),'') = '' THEN RAISE EXCEPTION 'Give the supplier a reason'; END IF;
    UPDATE product_submissions SET status='rejected', review_note=p_note, reviewed_by=auth.uid(),
           reviewed_at=now(), updated_at=now() WHERE id = p_id;
    RETURN NULL;
  END IF;

  problems := public.validate_specs(s.category_id, s.specs);   -- specs may have changed since submission
  IF array_length(problems, 1) > 0 THEN
    RAISE EXCEPTION 'Specs no longer valid: %', array_to_string(problems, '; ');
  END IF;

  IF s.brand_name IS NOT NULL THEN
    SELECT id INTO v_brand FROM brands WHERE lower(name) = lower(s.brand_name) LIMIT 1;
    IF v_brand IS NULL THEN
      INSERT INTO brands(name, status) VALUES (s.brand_name, 'active') RETURNING id INTO v_brand;
    END IF;
  END IF;

  -- legacy category enum, when the category (or its parent) came from the shop
  SELECT coalesce(c.legacy_enum, p.legacy_enum) INTO v_enum
    FROM catalog_categories c LEFT JOIN catalog_categories p ON p.id = c.parent_id WHERE c.id = s.category_id;

  INSERT INTO products(name, description, brand_id, vendor_id, price, currency, stock_quantity, min_order_quantity,
                       lead_time_days, dispatch_city, hsn_code, tax_rate, model_number, status, catalog_category_id,
                       category, subcategory_id)
  VALUES (s.name, s.description, v_brand, s.supplier_id, s.price, 'INR', s.stock_quantity, s.min_order_quantity,
          s.lead_time_days, s.dispatch_city, s.hsn_code, s.gst_rate, s.model_number, 'active', s.category_id,
          v_enum::product_category,
          (SELECT legacy_subcategory_id FROM catalog_categories WHERE id = s.category_id))
  RETURNING id INTO v_product;

  -- spec values: legacy columns go on the product row (the sync trigger copies them);
  -- the rest go straight into product_attribute_values.
  FOR a IN SELECT d.id, d.code, d.data_type, d.legacy_column FROM attribute_definitions d
           WHERE s.specs ? d.code AND d.deleted_at IS NULL LOOP
    v := s.specs -> a.code;
    IF jsonb_typeof(v) = 'null' THEN CONTINUE; END IF;
    IF a.legacy_column IS NOT NULL THEN
      SELECT format_type(atttypid, atttypmod) INTO v_coltype FROM pg_attribute
       WHERE attrelid = 'public.products'::regclass AND attname = a.legacy_column AND NOT attisdropped;
      IF v_coltype IS NULL THEN CONTINUE; END IF;
      IF jsonb_typeof(v) = 'array' THEN
        EXECUTE format('UPDATE products SET %I = $1::%s WHERE id = $2', a.legacy_column, v_coltype)
          USING ARRAY(SELECT jsonb_array_elements_text(v)), v_product;
      ELSE
        EXECUTE format('UPDATE products SET %I = $1::%s WHERE id = $2', a.legacy_column, v_coltype)
          USING v #>> '{}', v_product;
      END IF;
    ELSE
      INSERT INTO product_attribute_values(product_id, attribute_id, value_text, value_number, value_boolean, value_list)
      VALUES (v_product, a.id,
              CASE WHEN a.data_type IN ('text','number','enum') THEN v #>> '{}' END,
              CASE WHEN a.data_type = 'number' THEN (v #>> '{}')::numeric END,
              CASE WHEN a.data_type = 'boolean' THEN (v #>> '{}')::boolean END,
              CASE WHEN jsonb_typeof(v) = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(v)) END)
      ON CONFLICT (product_id, attribute_id) DO UPDATE SET value_text = EXCLUDED.value_text,
        value_number = EXCLUDED.value_number, value_boolean = EXCLUDED.value_boolean, value_list = EXCLUDED.value_list;
    END IF;
  END LOOP;

  UPDATE product_submissions SET status='approved', product_id=v_product, review_note=p_note,
         reviewed_by=auth.uid(), reviewed_at=now(), updated_at=now() WHERE id = p_id;
  RETURN v_product;
END $$;

-- -------------------------------------------------------- offers helper
-- Supplier adds/updates their own offer on an existing product.
CREATE OR REPLACE FUNCTION public.upsert_my_offer(p_product uuid, p_price numeric, p_stock int, p_moq int,
                                                  p_lead_days int, p_city text, p_status text DEFAULT 'active')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = auth.uid() AND c.status = 'active'
                 AND (c.role = 'seller' OR c.is_vendor)) THEN
    RAISE EXCEPTION 'Only approved suppliers can sell' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_price IS NULL OR p_price <= 0 THEN RAISE EXCEPTION 'Enter a price'; END IF;
  IF p_status NOT IN ('active','paused') THEN RAISE EXCEPTION 'Bad status'; END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = p_product AND coalesce(status,'active') = 'active') THEN
    RAISE EXCEPTION 'Product not found';
  END IF;
  IF EXISTS (SELECT 1 FROM supplier_offers WHERE product_id = p_product AND supplier_id = auth.uid()
             AND fulfilment_mode = 'supplier' AND source = 'legacy_product') THEN
    RAISE EXCEPTION 'You list this product already — change its price under My Products';
  END IF;
  INSERT INTO supplier_offers(product_id, supplier_id, price, stock_quantity, min_order_quantity, lead_time_days,
                              dispatch_city, status, source)
  VALUES (p_product, auth.uid(), round(p_price, 2), p_stock, greatest(coalesce(p_moq,1),1), p_lead_days,
          nullif(btrim(p_city),''), p_status, 'supplier')
  ON CONFLICT (product_id, supplier_id, fulfilment_mode) DO UPDATE SET
    price = EXCLUDED.price, stock_quantity = EXCLUDED.stock_quantity, min_order_quantity = EXCLUDED.min_order_quantity,
    lead_time_days = EXCLUDED.lead_time_days, dispatch_city = EXCLUDED.dispatch_city, status = EXCLUDED.status,
    updated_at = now()
  WHERE supplier_offers.source = 'supplier'
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

GRANT EXECUTE ON FUNCTION public.validate_specs(uuid, jsonb), public.submit_product(jsonb),
      public.withdraw_submission(uuid), public.review_submission(uuid, boolean, text),
      public.upsert_my_offer(uuid, numeric, int, int, int, text, text) TO authenticated;
