-- ============================================================================
-- Phase 4a — Spec-driven browsing: product specs, category facets and a
--            filtered product list with best supplier price  (ADDITIVE)
-- Undo: supabase/rollback/phase4a_undo.sql
-- ============================================================================

CREATE INDEX IF NOT EXISTS pav_product_idx ON public.product_attribute_values(product_id);
CREATE INDEX IF NOT EXISTS supplier_offers_product_active_idx ON public.supplier_offers(product_id) WHERE status = 'active';

-- Category and all its descendants
CREATE OR REPLACE FUNCTION public.category_subtree(p_category uuid)
RETURNS TABLE (id uuid) LANGUAGE sql STABLE SET search_path = public AS $$
  WITH RECURSIVE t AS (
    SELECT c.id FROM catalog_categories c WHERE c.id = p_category AND c.deleted_at IS NULL
    UNION ALL
    SELECT c.id FROM catalog_categories c JOIN t ON c.parent_id = t.id WHERE c.deleted_at IS NULL AND c.status = 'active')
  SELECT id FROM t;
$$;

-- ------------------------------------------------------------ product specs
CREATE OR REPLACE FUNCTION public.product_specs(p_product uuid)
RETURNS TABLE (code text, label text, unit text, value text, sort_order int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.code, a.label, a.unit,
         CASE WHEN a.data_type = 'boolean' THEN CASE WHEN v.value_boolean THEN 'Yes' ELSE 'No' END
              WHEN v.value_list IS NOT NULL THEN array_to_string(v.value_list, ', ')
              ELSE coalesce(v.value_text, trim(trailing '.' from trim(trailing '0' from v.value_number::text))) END,
         coalesce(ca.sort_order, 1000)
  FROM product_attribute_values v
  JOIN attribute_definitions a ON a.id = v.attribute_id AND a.deleted_at IS NULL
  JOIN products p ON p.id = v.product_id AND coalesce(p.status, 'active') = 'active'
  LEFT JOIN LATERAL (SELECT min(x.sort_order) AS sort_order FROM public.get_category_attributes(p.catalog_category_id) x
                     WHERE x.attribute_id = a.id) ca ON true
  WHERE v.product_id = p_product
    AND NOT (a.data_type = 'boolean' AND v.value_boolean IS NOT TRUE)       -- hide "No" flags
  ORDER BY 5, a.label;
$$;

-- ------------------------------------------------------------ facets
-- For each filterable spec of the category (incl. inherited), the values
-- found on its products with counts; numbers also get min/max.
CREATE OR REPLACE FUNCTION public.category_facets(p_category uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH prods AS (
    SELECT p.id FROM products p
    WHERE p.catalog_category_id IN (SELECT id FROM public.category_subtree(p_category)) AND coalesce(p.status,'active') = 'active'
  ), specs AS (
    SELECT DISTINCT ON (g.attribute_id) g.attribute_id, g.code, g.label, g.unit, g.data_type, g.sort_order
    FROM public.get_category_attributes(p_category) g WHERE g.is_filterable
  ), vals AS (
    SELECT s.code, s.label, s.unit, s.data_type, s.sort_order,
           CASE WHEN s.data_type = 'boolean' THEN CASE WHEN v.value_boolean THEN 'Yes' ELSE 'No' END
                WHEN v.value_number IS NOT NULL THEN trim(trailing '.' from trim(trailing '0' from v.value_number::text))
                ELSE btrim(v.value_text) END AS val,
           v.value_number, v.product_id
    FROM specs s JOIN product_attribute_values v ON v.attribute_id = s.attribute_id
    WHERE v.product_id IN (SELECT id FROM prods)
    UNION ALL
    SELECT s.code, s.label, s.unit, s.data_type, s.sort_order, unnest(v.value_list), NULL, v.product_id
    FROM specs s JOIN product_attribute_values v ON v.attribute_id = s.attribute_id
    WHERE v.product_id IN (SELECT id FROM prods) AND v.value_list IS NOT NULL
  ), counted AS (
    SELECT code, label, unit, data_type, sort_order, val, count(DISTINCT product_id) AS n, min(value_number) AS num
    FROM vals WHERE val IS NOT NULL AND val <> '' GROUP BY 1,2,3,4,5,6
  ), facets AS (
    SELECT code, label, unit, data_type, sort_order, count(*) AS distinct_values,
           min(num) AS min_value, max(num) AS max_value,
           (SELECT jsonb_agg(jsonb_build_object('value', c2.val, 'count', c2.n) ORDER BY c2.num NULLS LAST, c2.n DESC, c2.val)
            FROM (SELECT * FROM counted c3 WHERE c3.code = c.code ORDER BY c3.n DESC LIMIT 30) c2) AS options
    FROM counted c GROUP BY 1,2,3,4,5
  )
  SELECT jsonb_build_object(
    'products', (SELECT count(*) FROM prods),
    'brands', coalesce((SELECT jsonb_agg(jsonb_build_object('value', b.name, 'count', b.n) ORDER BY b.n DESC)
                        FROM (SELECT br.name, count(*) n FROM products p JOIN brands br ON br.id = p.brand_id
                              WHERE p.id IN (SELECT id FROM prods) GROUP BY br.name ORDER BY 2 DESC LIMIT 30) b), '[]'::jsonb),
    'facets', coalesce((SELECT jsonb_agg(jsonb_build_object('code', code, 'label', label, 'unit', unit, 'type', data_type,
                          'min', min_value, 'max', max_value, 'options', options) ORDER BY sort_order, label)
                        FROM facets WHERE distinct_values > 1 OR data_type = 'boolean'), '[]'::jsonb));
$$;

-- ------------------------------------------------------- filtered products
-- p_filters: {"thickness_mm": ["12","18"], "ply_grade": ["BWP"], "_brand": ["Century"],
--             "rated_current": {"min": 100, "max": 250}}
CREATE OR REPLACE FUNCTION public.category_products(p_category uuid, p_filters jsonb DEFAULT '{}'::jsonb,
                                                    p_search text DEFAULT NULL, p_sort text DEFAULT 'relevance',
                                                    p_limit int DEFAULT 24, p_offset int DEFAULT 0)
RETURNS TABLE (id uuid, name text, brand text, model_number text, image text, best_price numeric, offers bigint,
               fastest_dispatch_days int, in_stock boolean, total bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (   -- active filters only
    SELECT k, v FROM jsonb_each(coalesce(p_filters, '{}'::jsonb)) AS e(k, v)
    WHERE (jsonb_typeof(v) = 'array' AND jsonb_array_length(v) > 0) OR jsonb_typeof(v) = 'object'
  ), cand AS (
    SELECT p.* FROM products p
    WHERE p.catalog_category_id IN (SELECT c.id FROM public.category_subtree(p_category) c)
      AND coalesce(p.status,'active') = 'active'
      AND (p_search IS NULL OR btrim(p_search) = '' OR p.name ILIKE '%' || btrim(p_search) || '%'
           OR p.model_number ILIKE '%' || btrim(p_search) || '%')
      AND NOT EXISTS (          -- every filter must match
        SELECT 1 FROM f WHERE NOT (
          CASE
            WHEN f.k = '_brand' THEN EXISTS (SELECT 1 FROM brands b WHERE b.id = p.brand_id
                                             AND b.name IN (SELECT jsonb_array_elements_text(f.v)))
            WHEN jsonb_typeof(f.v) = 'array' THEN EXISTS (
              SELECT 1 FROM product_attribute_values pv JOIN attribute_definitions a ON a.id = pv.attribute_id AND a.code = f.k
              WHERE pv.product_id = p.id AND (
                    lower(btrim(pv.value_text)) IN (SELECT lower(x) FROM jsonb_array_elements_text(f.v) x)
                 OR trim(trailing '.' from trim(trailing '0' from pv.value_number::text)) IN (SELECT jsonb_array_elements_text(f.v))
                 OR (pv.value_boolean IS NOT NULL AND (CASE WHEN pv.value_boolean THEN 'Yes' ELSE 'No' END) IN (SELECT jsonb_array_elements_text(f.v)))
                 OR (pv.value_list IS NOT NULL AND pv.value_list && ARRAY(SELECT jsonb_array_elements_text(f.v)))))
            ELSE EXISTS (
              SELECT 1 FROM product_attribute_values pv JOIN attribute_definitions a ON a.id = pv.attribute_id AND a.code = f.k
              WHERE pv.product_id = p.id AND pv.value_number IS NOT NULL
                AND (f.v->>'min' IS NULL OR pv.value_number >= (f.v->>'min')::numeric)
                AND (f.v->>'max' IS NULL OR pv.value_number <= (f.v->>'max')::numeric))
          END))
  ), best AS (
    SELECT o.product_id, min(o.price) AS price, count(*) AS n, min(o.lead_time_days) AS lead,
           bool_or(coalesce(o.stock_quantity, 0) > 0) AS stock
    FROM supplier_offers o WHERE o.status = 'active' AND o.product_id IN (SELECT cand.id FROM cand) GROUP BY o.product_id
  ), rows AS (
    SELECT p.id, p.name, b.name AS brand, p.model_number,
           (CASE WHEN jsonb_typeof(to_jsonb(p)->'Images') = 'array' THEN to_jsonb(p)->'Images'->>0 END) AS image,
           coalesce(best.price, p.price) AS best_price, coalesce(best.n, 0) AS offers, best.lead,
           coalesce(best.stock, coalesce(p.stock_quantity,0) > 0) AS stock, p.sort_order, p.created_at
    FROM cand p
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN best ON best.product_id = p.id
  )
  SELECT r.id, r.name, r.brand, r.model_number, r.image, r.best_price, r.offers, r.lead, r.stock, count(*) OVER ()
  FROM rows r
  ORDER BY
    CASE WHEN p_sort = 'price_asc'  THEN r.best_price END ASC NULLS LAST,
    CASE WHEN p_sort = 'price_desc' THEN r.best_price END DESC NULLS LAST,
    CASE WHEN p_sort = 'newest'     THEN r.created_at END DESC,
    r.stock DESC, r.offers DESC, r.sort_order NULLS LAST, r.name
  LIMIT least(greatest(coalesce(p_limit, 24), 1), 96) OFFSET greatest(coalesce(p_offset, 0), 0);
$$;

-- category header info (path for breadcrumbs, children with counts)
CREATE OR REPLACE FUNCTION public.category_info(p_category uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'name', c.name, 'fulfilment', c.fulfilment_profile,
    'vertical', jsonb_build_object('code', v.code, 'name', v.name, 'status', v.status),
    'path', (WITH RECURSIVE up AS (SELECT id, parent_id, name, 0 AS lvl FROM catalog_categories WHERE id = c.parent_id
                                   UNION ALL SELECT x.id, x.parent_id, x.name, up.lvl + 1 FROM catalog_categories x JOIN up ON x.id = up.parent_id)
             SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY lvl DESC), '[]'::jsonb) FROM up),
    'children', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name,
                   'products', (SELECT count(*) FROM products p WHERE p.catalog_category_id IN (SELECT id FROM public.category_subtree(k.id))
                                AND coalesce(p.status,'active') = 'active')) ORDER BY k.sort_order, k.name), '[]'::jsonb)
                 FROM catalog_categories k WHERE k.parent_id = c.id AND k.deleted_at IS NULL AND k.status = 'active'))
  FROM catalog_categories c JOIN verticals v ON v.id = c.vertical_id
  WHERE c.id = p_category AND c.deleted_at IS NULL;
$$;

GRANT EXECUTE ON FUNCTION public.category_subtree(uuid), public.product_specs(uuid), public.category_facets(uuid),
      public.category_products(uuid, jsonb, text, text, int, int), public.category_info(uuid) TO anon, authenticated;
