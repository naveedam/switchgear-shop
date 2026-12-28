-- ============================================================================
-- Phase 3d — BOQ editor: generic BOQ columns on project lines, team access,
--            line ordering, catalogue links  (ADDITIVE)
-- Undo: supabase/rollback/phase3d_undo.sql
-- ============================================================================

ALTER TABLE public.project_bom_items
  ADD COLUMN IF NOT EXISTS line_no        int,
  ADD COLUMN IF NOT EXISTS section        text,
  ADD COLUMN IF NOT EXISTS item_code      text,
  ADD COLUMN IF NOT EXISTS unit           text NOT NULL DEFAULT 'Nos',
  ADD COLUMN IF NOT EXISTS specification  text,
  ADD COLUMN IF NOT EXISTS notes          text,
  ADD COLUMN IF NOT EXISTS product_id     uuid REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source         text NOT NULL DEFAULT 'drawing'
                                          CHECK (source IN ('drawing','excel','manual'));

-- number existing lines in their current (created) order, per project
UPDATE public.project_bom_items b SET line_no = x.rn
FROM (SELECT id, row_number() OVER (PARTITION BY project_id ORDER BY created_at, id) AS rn FROM public.project_bom_items) x
WHERE b.id = x.id AND b.line_no IS NULL;

CREATE INDEX IF NOT EXISTS project_bom_items_order_idx ON public.project_bom_items(project_id, line_no);

-- new lines go to the end unless a position is given
CREATE OR REPLACE FUNCTION public.project_bom_items_line_no()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.line_no IS NULL THEN
    NEW.line_no := coalesce((SELECT max(line_no) FROM project_bom_items WHERE project_id = NEW.project_id), 0) + 1;
  END IF;
  IF NEW.quantity IS NULL OR NEW.quantity <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_project_bom_items_line_no ON public.project_bom_items;
CREATE TRIGGER trg_project_bom_items_line_no BEFORE INSERT ON public.project_bom_items
  FOR EACH ROW EXECUTE FUNCTION public.project_bom_items_line_no();

-- team members with boq.manage on the project's organisation (within their
-- project scope) can read and edit its BOQ — in addition to existing rules
DROP POLICY IF EXISTS "org members manage BOQ" ON public.project_bom_items;
CREATE POLICY "org members manage BOQ" ON public.project_bom_items FOR ALL
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.organisation_id IS NOT NULL
                 AND public.has_permission(p.organisation_id, 'boq.manage') AND public.has_scope(p.organisation_id, 'project', p.id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.organisation_id IS NOT NULL
                 AND public.has_permission(p.organisation_id, 'boq.manage') AND public.has_scope(p.organisation_id, 'project', p.id)));
DROP POLICY IF EXISTS "org members view BOQ" ON public.project_bom_items;
CREATE POLICY "org members view BOQ" ON public.project_bom_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.organisation_id IS NOT NULL
                 AND public.has_permission(p.organisation_id, 'projects.view') AND public.has_scope(p.organisation_id, 'project', p.id)));

-- -------------------------------------------- reorder in one call
CREATE OR REPLACE FUNCTION public.reorder_boq(p_project uuid, p_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = p_project AND (
        p.buyer_id = auth.uid() OR public.is_platform_admin()
        OR (p.organisation_id IS NOT NULL AND public.has_permission(p.organisation_id, 'boq.manage')
            AND public.has_scope(p.organisation_id, 'project', p.id)))) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_ids) i WHERE NOT EXISTS (SELECT 1 FROM project_bom_items b WHERE b.id = i AND b.project_id = p_project)) THEN
    RAISE EXCEPTION 'Some lines aren''t in this project';
  END IF;
  UPDATE project_bom_items b SET line_no = x.ord, updated_at = now()
  FROM (SELECT id, ord FROM unnest(p_ids) WITH ORDINALITY AS t(id, ord)) x
  WHERE b.id = x.id AND b.project_id = p_project;
END $$;

-- ------------------------------------- catalogue search for linking a line
CREATE OR REPLACE FUNCTION public.catalogue_lookup(p_query text, p_limit int DEFAULT 15)
RETURNS TABLE (id uuid, name text, brand text, model_number text, category text, price numeric, offers bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.name, b.name, p.model_number, c.name, p.price,
         (SELECT count(*) FROM supplier_offers o WHERE o.product_id = p.id AND o.status = 'active')
  FROM products p
  LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN catalog_categories c ON c.id = p.catalog_category_id
  WHERE coalesce(p.status, 'active') = 'active'
    AND length(btrim(coalesce(p_query,''))) >= 2
    AND (p.name ILIKE '%' || btrim(p_query) || '%' OR p.model_number ILIKE '%' || btrim(p_query) || '%'
         OR p.sku ILIKE '%' || btrim(p_query) || '%' OR b.name ILIKE '%' || btrim(p_query) || '%')
  ORDER BY (p.model_number ILIKE btrim(p_query)) DESC, p.name
  LIMIT least(greatest(coalesce(p_limit, 15), 1), 50);
$$;

GRANT EXECUTE ON FUNCTION public.reorder_boq(uuid, uuid[]), public.catalogue_lookup(text, int) TO authenticated;
