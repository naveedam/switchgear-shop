-- Phase 3d UNDO — removes the BOQ editor additions. BOQ lines stay; their new columns are dropped.
BEGIN;
DROP FUNCTION IF EXISTS public.catalogue_lookup(text, int);
DROP FUNCTION IF EXISTS public.reorder_boq(uuid, uuid[]);
DROP POLICY IF EXISTS "org members view BOQ" ON public.project_bom_items;
DROP POLICY IF EXISTS "org members manage BOQ" ON public.project_bom_items;
DROP TRIGGER IF EXISTS trg_project_bom_items_line_no ON public.project_bom_items;
DROP FUNCTION IF EXISTS public.project_bom_items_line_no();
ALTER TABLE public.project_bom_items DROP COLUMN IF EXISTS source, DROP COLUMN IF EXISTS product_id, DROP COLUMN IF EXISTS notes,
  DROP COLUMN IF EXISTS specification, DROP COLUMN IF EXISTS unit, DROP COLUMN IF EXISTS item_code, DROP COLUMN IF EXISTS section, DROP COLUMN IF EXISTS line_no;
COMMIT;
