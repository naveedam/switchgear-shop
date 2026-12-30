-- Undo: back to counting only products placed directly in a category
CREATE OR REPLACE VIEW public.catalog_category_tree
WITH (security_invoker = true) AS
WITH RECURSIVE t AS (
  SELECT c.id, c.vertical_id, c.parent_id, c.name, c.slug, c.depth, c.sort_order, c.status,
         c.fulfilment_profile, c.slug::text AS path, ARRAY[c.name] AS name_path
  FROM public.catalog_categories c WHERE c.parent_id IS NULL AND c.deleted_at IS NULL
  UNION ALL
  SELECT c.id, c.vertical_id, c.parent_id, c.name, c.slug, c.depth, c.sort_order, c.status,
         c.fulfilment_profile, t.path || '/' || c.slug, t.name_path || c.name
  FROM public.catalog_categories c JOIN t ON c.parent_id = t.id WHERE c.deleted_at IS NULL)
SELECT t.*, v.code AS vertical_code, v.name AS vertical_name,
       (SELECT count(*) FROM public.products p WHERE p.catalog_category_id = t.id) AS product_count,
       coalesce(cc.legacy_enum, pc.legacy_enum) AS shop_category,
       cc.legacy_subcategory_id
FROM t
JOIN public.verticals v ON v.id = t.vertical_id
JOIN public.catalog_categories cc ON cc.id = t.id
LEFT JOIN public.catalog_categories pc ON pc.id = t.parent_id;
GRANT SELECT ON public.catalog_category_tree TO anon, authenticated;
