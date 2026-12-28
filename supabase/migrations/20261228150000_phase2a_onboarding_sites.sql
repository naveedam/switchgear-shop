-- ============================================================================
-- Phase 2a — Buyer onboarding, sites & buildings, workspace summary (ADDITIVE)
-- Undo: supabase/rollback/phase2a_undo.sql
-- ============================================================================

-- ------------------------------------------------ organisation profile fields
ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS segment     text,      -- e.g. electrical_contractor, panel_builder, residential_developer
  ADD COLUMN IF NOT EXISTS city        text,
  ADD COLUMN IF NOT EXISTS website     text,
  ADD COLUMN IF NOT EXISTS team_size   text,
  ADD COLUMN IF NOT EXISTS trades      text[] NOT NULL DEFAULT '{}',   -- verticals.code they buy
  ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz;

-- --------------------------------------------------------- sites & buildings
CREATE TABLE IF NOT EXISTS public.sites (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  name            text NOT NULL,
  site_type       text NOT NULL DEFAULT 'project_site'
                  CHECK (site_type IN ('project_site','managed_building','campus','office','plant',
                                       'residential_community','retail','warehouse','other')),
  client_name     text,              -- for FM: whose building this is
  address         text,
  city            text,
  pincode         text CHECK (pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$'),
  state_code      text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','archived')),
  created_by      uuid DEFAULT auth.uid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
CREATE INDEX IF NOT EXISTS sites_org_idx ON public.sites(organisation_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.buildings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  name            text NOT NULL,
  building_type   text NOT NULL DEFAULT 'commercial'
                  CHECK (building_type IN ('commercial','residential','mixed_use','industrial','retail','hospital','education','other')),
  floors          int CHECK (floors IS NULL OR floors BETWEEN 0 and 200),
  units           int CHECK (units IS NULL OR units >= 0),
  area_sqft       numeric CHECK (area_sqft IS NULL OR area_sqft >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
CREATE INDEX IF NOT EXISTS buildings_site_idx ON public.buildings(site_id) WHERE deleted_at IS NULL;

-- A building always belongs to its site's organisation.
CREATE OR REPLACE FUNCTION public.buildings_set_org()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.organisation_id := (SELECT organisation_id FROM sites WHERE id = NEW.site_id);
  IF NEW.organisation_id IS NULL THEN RAISE EXCEPTION 'Site not found'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_buildings_set_org ON public.buildings;
CREATE TRIGGER trg_buildings_set_org BEFORE INSERT OR UPDATE ON public.buildings
  FOR EACH ROW EXECUTE FUNCTION public.buildings_set_org();

ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES public.sites(id);

ALTER TABLE public.sites     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buildings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "members view sites" ON public.sites;
CREATE POLICY "members view sites" ON public.sites FOR SELECT
  USING (deleted_at IS NULL AND public.has_permission(organisation_id, 'projects.view')
         AND public.has_scope(organisation_id, 'site', id));
DROP POLICY IF EXISTS "managers write sites" ON public.sites;
CREATE POLICY "managers write sites" ON public.sites FOR ALL
  USING (public.has_permission(organisation_id, 'sites.manage') AND public.has_scope(organisation_id, 'site', id))
  WITH CHECK (public.has_permission(organisation_id, 'sites.manage'));

DROP POLICY IF EXISTS "members view buildings" ON public.buildings;
CREATE POLICY "members view buildings" ON public.buildings FOR SELECT
  USING (deleted_at IS NULL AND public.has_permission(organisation_id, 'projects.view')
         AND public.has_scope(organisation_id, 'site', site_id)
         AND public.has_scope(organisation_id, 'building', id));
DROP POLICY IF EXISTS "managers write buildings" ON public.buildings;
CREATE POLICY "managers write buildings" ON public.buildings FOR ALL
  USING (public.has_permission(organisation_id, 'sites.manage') AND public.has_scope(organisation_id, 'site', site_id))
  WITH CHECK (public.has_permission(organisation_id, 'sites.manage'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sites, public.buildings TO authenticated;

-- Developers and contractors need sites.manage on the owner/admin roles
-- (already granted) — project managers get it too.
INSERT INTO public.role_permissions(role_code, permission_code) VALUES ('project_manager','sites.manage')
ON CONFLICT DO NOTHING;

-- --------------------------------------------------------------- onboarding
-- Sets the organisation type and profile. Buyer-side types only; suppliers
-- keep using seller registration, platform orgs are untouchable.
CREATE OR REPLACE FUNCTION public.complete_onboarding(p_org uuid, p_type text, p_details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o record; v_name text := nullif(btrim(p_details->>'name'), '');
        v_gstin text := upper(nullif(btrim(p_details->>'gstin'), ''));
        v_trades text[];
BEGIN
  IF NOT public.has_permission(p_org, 'org.manage') THEN
    RAISE EXCEPTION 'Only the owner or an administrator can set up the company' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM organisations WHERE id = p_org FOR UPDATE;
  IF o.org_type IN ('supplier','platform') THEN
    RAISE EXCEPTION 'This account is a % account', o.org_type;
  END IF;
  IF p_type NOT IN ('buyer','contractor','developer','fm','interior') THEN
    RAISE EXCEPTION 'Unknown company type %', p_type;
  END IF;
  IF v_gstin IS NOT NULL AND v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'GSTIN % doesn''t look right', v_gstin;
  END IF;
  SELECT coalesce(array_agg(DISTINCT t), '{}') INTO v_trades
    FROM jsonb_array_elements_text(coalesce(p_details->'trades','[]'::jsonb)) t
   WHERE t IN (SELECT code FROM verticals);

  -- companies first (keeps the legacy row in step; its trigger syncs name/gstin back)
  IF o.company_id IS NOT NULL THEN
    UPDATE companies SET
      name       = coalesce(v_name, name),
      gstin      = coalesce(v_gstin, gstin),
      state_code = coalesce(left(v_gstin, 2), state_code),
      phone      = coalesce(nullif(btrim(p_details->>'phone'),''), phone),
      updated_at = now()
    WHERE id = o.company_id;
  END IF;

  UPDATE organisations SET
    org_type   = p_type,
    name       = coalesce(v_name, name),
    gstin      = coalesce(v_gstin, gstin),
    state_code = coalesce(left(v_gstin, 2), state_code),
    segment    = nullif(btrim(p_details->>'segment'), ''),
    city       = nullif(btrim(p_details->>'city'), ''),
    website    = nullif(btrim(p_details->>'website'), ''),
    team_size  = nullif(btrim(p_details->>'team_size'), ''),
    trades     = v_trades,
    onboarding_completed_at = coalesce(onboarding_completed_at, now()),
    updated_at = now()
  WHERE id = p_org;

  PERFORM public.org_log(p_org, 'org.onboarded', p_type, p_details - 'gstin');
END $$;

-- -------------------------------------------------------- workspace summary
CREATE OR REPLACE FUNCTION public.workspace_summary(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  IF NOT (public.is_org_member(p_org) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object(
    'members',    (SELECT count(*) FROM organisation_members WHERE organisation_id = p_org AND status = 'active'),
    'projects',   (SELECT count(*) FROM projects WHERE organisation_id = p_org
                     AND public.has_scope(p_org, 'project', id)),
    'sites',      (SELECT count(*) FROM sites WHERE organisation_id = p_org AND deleted_at IS NULL
                     AND public.has_scope(p_org, 'site', id)),
    'buildings',  (SELECT count(*) FROM buildings b WHERE b.organisation_id = p_org AND b.deleted_at IS NULL
                     AND public.has_scope(p_org, 'site', b.site_id)),
    'open_rfqs',  (SELECT count(*) FROM rfqs WHERE buyer_id IN
                     (SELECT user_id FROM organisation_members WHERE organisation_id = p_org AND status = 'active')
                     AND coalesce(status,'') NOT IN ('closed','cancelled','awarded','expired')),
    'orders_30d', (SELECT count(*) FROM orders WHERE buyer_id IN
                     (SELECT user_id FROM organisation_members WHERE organisation_id = p_org AND status = 'active')
                     AND created_at > now() - interval '30 days'),
    'spend_30d',  (SELECT coalesce(sum(total_amount),0) FROM orders WHERE buyer_id IN
                     (SELECT user_id FROM organisation_members WHERE organisation_id = p_org AND status = 'active')
                     AND created_at > now() - interval '30 days'
                     AND coalesce(payment_status,'') IN ('paid','verified','completed'))
  ) INTO r;
  RETURN r;
END $$;

GRANT EXECUTE ON FUNCTION public.complete_onboarding(uuid, text, jsonb), public.workspace_summary(uuid) TO authenticated;
