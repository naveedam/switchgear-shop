-- ============================================================================
-- Phase 3e — Architectural / interior take-off: how each BOQ quantity was
--            obtained, net quantity and wastage  (ADDITIVE)
-- Undo: supabase/rollback/phase3e_undo.sql
-- ============================================================================
ALTER TABLE public.project_bom_items
  ADD COLUMN IF NOT EXISTS trade        text NOT NULL DEFAULT 'electrical' CHECK (trade IN ('electrical','architectural')),
  ADD COLUMN IF NOT EXISTS basis        text CHECK (basis IS NULL OR basis IN ('schedule','counted','measured','estimated','confirmed')),
  ADD COLUMN IF NOT EXISTS net_quantity numeric CHECK (net_quantity IS NULL OR net_quantity >= 0),
  ADD COLUMN IF NOT EXISTS wastage_pct  numeric CHECK (wastage_pct IS NULL OR wastage_pct BETWEEN 0 AND 30);

-- Editing the quantity of an estimated line means the buyer has checked it.
CREATE OR REPLACE FUNCTION public.project_bom_items_confirm_estimate()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.basis = 'estimated' AND NEW.quantity IS DISTINCT FROM OLD.quantity AND NEW.basis IS NOT DISTINCT FROM OLD.basis THEN
    NEW.basis := 'confirmed';
    NEW.validation_status := 'complete';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_project_bom_items_confirm_estimate ON public.project_bom_items;
CREATE TRIGGER trg_project_bom_items_confirm_estimate BEFORE UPDATE ON public.project_bom_items
  FOR EACH ROW EXECUTE FUNCTION public.project_bom_items_confirm_estimate();
