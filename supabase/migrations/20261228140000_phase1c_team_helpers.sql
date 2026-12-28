-- Phase 1c — helpers for the Team page (additive)
-- Members with their email/name, readable only by members of that organisation.
CREATE OR REPLACE FUNCTION public.org_members_list(p_org uuid)
RETURNS TABLE (member_id uuid, user_id uuid, email text, name text, role_code text, role_name text,
               status text, joined_at timestamptz, scopes jsonb, is_me boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_org_member(p_org) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT m.id, m.user_id, u.email::text,
         coalesce(u.raw_user_meta_data->>'name', split_part(u.email::text,'@',1)),
         m.role_code, r.name, m.status, m.created_at,
         coalesce((SELECT jsonb_agg(jsonb_build_object('scope_type', g.scope_type, 'scope_id', g.scope_id))
                   FROM scope_grants g WHERE g.member_id = m.id), '[]'::jsonb),
         m.user_id = auth.uid()
  FROM organisation_members m
  JOIN roles r ON r.code = m.role_code
  LEFT JOIN auth.users u ON u.id = m.user_id
  WHERE m.organisation_id = p_org AND m.status = 'active'
  ORDER BY r.sort_order, u.email;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_invitation(p_invitation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i record;
BEGIN
  SELECT * INTO i FROM organisation_invitations WHERE id = p_invitation FOR UPDATE;
  IF i.id IS NULL OR NOT public.has_permission(i.organisation_id, 'members.manage') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE organisation_invitations SET status = 'revoked' WHERE id = p_invitation AND status = 'pending';
  PERFORM public.org_log(i.organisation_id, 'member.invite_revoked', i.email, NULL);
END $$;

-- What an invitee sees before accepting (no sensitive data).
CREATE OR REPLACE FUNCTION public.invitation_preview(p_token uuid)
RETURNS TABLE (organisation_name text, role_name text, email text, status text, expired boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.name, r.name,
         regexp_replace(i.email, '^(.).*(@.*)$', '\1•••\2'),
         i.status, i.expires_at < now()
  FROM organisation_invitations i
  JOIN organisations o ON o.id = i.organisation_id
  JOIN roles r ON r.code = i.role_code
  WHERE i.token = p_token;
$$;

GRANT EXECUTE ON FUNCTION public.org_members_list(uuid), public.revoke_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.invitation_preview(uuid) TO anon, authenticated;

-- Category tree view: add the old shop slugs so the platform pages can link
-- straight into the existing SwitchgearShop listing pages (columns appended).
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
