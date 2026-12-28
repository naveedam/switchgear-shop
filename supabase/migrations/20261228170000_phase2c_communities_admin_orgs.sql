-- ============================================================================
-- Phase 2c — Communities & residents, admin organisation controls (ADDITIVE)
-- Undo: supabase/rollback/phase2c_undo.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.communities (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),   -- developer / FM running it
  site_id         uuid REFERENCES public.sites(id),
  slug            text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 60),
  name            text NOT NULL,
  description     text,
  city            text,
  join_mode       text NOT NULL DEFAULT 'approval' CHECK (join_mode IN ('open','code','approval')),
  join_code       text,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','closed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT communities_code_needed CHECK (join_mode <> 'code' OR coalesce(btrim(join_code),'') <> '')
);

CREATE TABLE IF NOT EXISTS public.community_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id    uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL,
  household_id    uuid REFERENCES public.organisations(id),
  building_id     uuid REFERENCES public.buildings(id),
  unit_label      text,
  phone           text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected','left')),
  reviewed_by     uuid,
  reviewed_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, user_id)
);
CREATE INDEX IF NOT EXISTS community_members_user_idx ON public.community_members(user_id);

ALTER TABLE public.communities       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public reads live communities" ON public.communities;
CREATE POLICY "public reads live communities" ON public.communities FOR SELECT
  USING (status = 'live' OR public.has_permission(organisation_id, 'community.manage'));
DROP POLICY IF EXISTS "managers write communities" ON public.communities;
CREATE POLICY "managers write communities" ON public.communities FOR ALL
  USING (public.has_permission(organisation_id, 'community.manage'))
  WITH CHECK (public.has_permission(organisation_id, 'community.manage')
              AND (site_id IS NULL OR EXISTS (SELECT 1 FROM public.sites s WHERE s.id = site_id AND s.organisation_id = communities.organisation_id)));

DROP POLICY IF EXISTS "residents and managers read members" ON public.community_members;
CREATE POLICY "residents and managers read members" ON public.community_members FOR SELECT
  USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.communities c WHERE c.id = community_id
                                         AND public.has_permission(c.organisation_id, 'community.manage')));

GRANT SELECT ON public.communities TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.communities TO authenticated;
GRANT SELECT ON public.community_members TO authenticated;   -- writes via functions only

-- Developers and FM companies can run communities: their owner/admin roles
-- already hold community.manage; facility managers get it too.
INSERT INTO public.role_permissions(role_code, permission_code) VALUES ('facility_manager','community.manage')
ON CONFLICT DO NOTHING;

-- -------------------------------------------- public view for the join page
CREATE OR REPLACE FUNCTION public.community_public(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'city', c.city, 'join_mode', c.join_mode,
    'run_by', o.name,
    'buildings', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name)
                           FROM buildings b WHERE b.site_id = c.site_id AND b.deleted_at IS NULL), '[]'::jsonb),
    'my_status', (SELECT m.status FROM community_members m WHERE m.community_id = c.id AND m.user_id = auth.uid()))
  FROM communities c JOIN organisations o ON o.id = c.organisation_id
  WHERE c.slug = lower(p_slug) AND c.status = 'live';
$$;

-- ------------------------------------------------------------------ join
CREATE OR REPLACE FUNCTION public.join_community(p_slug text, p_code text, p_building uuid, p_unit text, p_phone text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; v_household uuid; v_status text; v_existing text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM organisations WHERE id = auth.uid() AND status IN ('suspended','closed')) THEN
    RAISE EXCEPTION 'Your account is suspended. Contact support.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM communities WHERE slug = lower(p_slug) AND status = 'live';
  IF c.id IS NULL THEN RAISE EXCEPTION 'Community not found'; END IF;
  IF coalesce(btrim(p_unit),'') = '' THEN RAISE EXCEPTION 'Enter your flat or unit number'; END IF;
  IF p_building IS NOT NULL AND NOT EXISTS (SELECT 1 FROM buildings WHERE id = p_building AND site_id = c.site_id) THEN
    RAISE EXCEPTION 'Choose a building in this community';
  END IF;
  IF c.join_mode = 'code' AND lower(btrim(coalesce(p_code,''))) <> lower(btrim(c.join_code)) THEN
    RAISE EXCEPTION 'That joining code isn''t right' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT status INTO v_existing FROM community_members WHERE community_id = c.id AND user_id = auth.uid();
  IF v_existing IN ('active','pending') THEN RETURN v_existing; END IF;

  -- The user's own organisation becomes their household if it isn't a business yet.
  UPDATE organisations SET org_type = 'resident_household', updated_at = now()
   WHERE id = auth.uid() AND org_type = 'buyer' AND onboarding_completed_at IS NULL;
  v_household := (SELECT id FROM organisations WHERE id = auth.uid());

  v_status := CASE WHEN c.join_mode IN ('open','code') THEN 'active' ELSE 'pending' END;
  INSERT INTO community_members(community_id, user_id, household_id, building_id, unit_label, phone, status)
  VALUES (c.id, auth.uid(), v_household, p_building, btrim(p_unit), nullif(btrim(p_phone),''), v_status)
  ON CONFLICT (community_id, user_id) DO UPDATE SET building_id = EXCLUDED.building_id, unit_label = EXCLUDED.unit_label,
    phone = EXCLUDED.phone, status = EXCLUDED.status, reviewed_by = NULL, reviewed_at = NULL;
  RETURN v_status;
END $$;

CREATE OR REPLACE FUNCTION public.review_community_member(p_member uuid, p_approve boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m record;
BEGIN
  SELECT cm.*, c.organisation_id INTO m FROM community_members cm JOIN communities c ON c.id = cm.community_id WHERE cm.id = p_member;
  IF m.id IS NULL OR NOT public.has_permission(m.organisation_id, 'community.manage') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE community_members SET status = CASE WHEN p_approve THEN 'active' ELSE 'rejected' END,
         reviewed_by = auth.uid(), reviewed_at = now() WHERE id = p_member;
END $$;

-- Residents with email/name for the manager's list
CREATE OR REPLACE FUNCTION public.community_member_list(p_community uuid)
RETURNS TABLE (member_id uuid, email text, name text, building text, unit_label text, phone text, status text, joined_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM communities c WHERE c.id = p_community AND public.has_permission(c.organisation_id, 'community.manage')) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT m.id, u.email::text, coalesce(u.raw_user_meta_data->>'name', split_part(u.email::text,'@',1)),
         b.name, m.unit_label, m.phone, m.status, m.created_at
  FROM community_members m LEFT JOIN auth.users u ON u.id = m.user_id LEFT JOIN buildings b ON b.id = m.building_id
  WHERE m.community_id = p_community
  ORDER BY (m.status = 'pending') DESC, m.created_at DESC;
END $$;

-- --------------------------------------------- admin: organisation controls
CREATE OR REPLACE FUNCTION public.admin_organisations(p_search text DEFAULT NULL, p_type text DEFAULT NULL)
RETURNS TABLE (id uuid, name text, org_type text, gstin text, gst_verified boolean, status text, city text,
               members bigint, onboarded boolean, created_at timestamptz, owner_email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Administrators only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT o.id, o.name, o.org_type, o.gstin, coalesce(c.gst_verified, false), o.status, o.city,
         (SELECT count(*) FROM organisation_members m WHERE m.organisation_id = o.id AND m.status = 'active'),
         o.onboarding_completed_at IS NOT NULL, o.created_at,
         (SELECT u.email::text FROM auth.users u WHERE u.id = o.id)
  FROM organisations o LEFT JOIN companies c ON c.id = o.company_id
  WHERE o.deleted_at IS NULL
    AND (p_type IS NULL OR o.org_type = p_type)
    AND (p_search IS NULL OR o.name ILIKE '%' || p_search || '%' OR o.gstin ILIKE '%' || p_search || '%')
  ORDER BY o.created_at DESC
  LIMIT 500;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_organisation(p_org uuid, p_status text DEFAULT NULL, p_gst_verified boolean DEFAULT NULL, p_type text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o record;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Administrators only' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO o FROM organisations WHERE id = p_org FOR UPDATE;
  IF o.id IS NULL THEN RAISE EXCEPTION 'Not found'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active','suspended','pending','closed') THEN RAISE EXCEPTION 'Bad status'; END IF;
  IF p_type IS NOT NULL AND p_type NOT IN ('buyer','contractor','developer','fm','interior','resident_household') THEN
    RAISE EXCEPTION 'Bad type';
  END IF;
  IF p_gst_verified IS TRUE AND o.gstin IS NULL THEN RAISE EXCEPTION 'No GSTIN on file'; END IF;

  IF o.company_id IS NOT NULL THEN
    UPDATE companies SET
      status = coalesce(p_status, status),
      gst_verified = coalesce(p_gst_verified, gst_verified),
      gst_verified_at = CASE WHEN p_gst_verified IS TRUE THEN now() WHEN p_gst_verified IS FALSE THEN NULL ELSE gst_verified_at END
    WHERE id = o.company_id;
  END IF;
  UPDATE organisations SET status = coalesce(p_status, status), org_type = coalesce(p_type, org_type), updated_at = now()
   WHERE id = p_org;
  PERFORM public.org_log(p_org, 'admin.org_updated', NULL,
    jsonb_strip_nulls(jsonb_build_object('status', p_status, 'gst_verified', p_gst_verified, 'type', p_type)));
END $$;

GRANT EXECUTE ON FUNCTION public.community_public(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_community(text, text, uuid, text, text), public.review_community_member(uuid, boolean),
      public.community_member_list(uuid), public.admin_organisations(text, text),
      public.admin_set_organisation(uuid, text, boolean, text) TO authenticated;
