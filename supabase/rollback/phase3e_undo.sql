BEGIN;
DROP TRIGGER IF EXISTS trg_project_bom_items_confirm_estimate ON public.project_bom_items;
DROP FUNCTION IF EXISTS public.project_bom_items_confirm_estimate();
ALTER TABLE public.project_bom_items DROP COLUMN IF EXISTS wastage_pct, DROP COLUMN IF EXISTS net_quantity,
  DROP COLUMN IF EXISTS basis, DROP COLUMN IF EXISTS trade;
COMMIT;
