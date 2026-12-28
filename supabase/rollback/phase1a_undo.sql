-- Phase 1a UNDO — removes only what Phase 1a added. Existing products,
-- categories, subcategories and prices are not touched.
BEGIN;
DROP TRIGGER IF EXISTS trg_products_catalog_before_write ON public.products;
DROP TRIGGER IF EXISTS trg_products_catalog_after_write ON public.products;
DROP TRIGGER IF EXISTS trg_product_subcategories_to_catalog ON public.product_subcategories;
DROP VIEW IF EXISTS public.catalog_category_tree;
DROP FUNCTION IF EXISTS public.get_category_attributes(uuid);
DROP FUNCTION IF EXISTS public.products_catalog_before_write();
DROP FUNCTION IF EXISTS public.products_catalog_after_write();
DROP FUNCTION IF EXISTS public.product_subcategories_to_catalog();
DROP FUNCTION IF EXISTS public.sync_product_attribute_values(uuid, jsonb);
DROP FUNCTION IF EXISTS public.catalog_category_for(uuid, text);
ALTER TABLE public.products DROP COLUMN IF EXISTS catalog_category_id;
DROP TABLE IF EXISTS public.supplier_offers;
DROP TABLE IF EXISTS public.product_attribute_values;
DROP TABLE IF EXISTS public.category_attributes;
DROP TABLE IF EXISTS public.attribute_definitions;
DROP TRIGGER IF EXISTS trg_catalog_categories_before_write ON public.catalog_categories;
DROP TABLE IF EXISTS public.catalog_categories;
DROP FUNCTION IF EXISTS public.catalog_categories_before_write();
DROP FUNCTION IF EXISTS public.catalog_slugify(text);
DROP TABLE IF EXISTS public.catalog_exclusions;
DROP TABLE IF EXISTS public.verticals;
COMMIT;
