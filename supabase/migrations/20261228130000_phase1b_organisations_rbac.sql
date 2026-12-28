-- ============================================================================
-- Phase 1b — Organisations, members, roles, permissions, scopes  (ADDITIVE)
--
--  * organisations        one row per existing company (same id) + Platform
--  * roles / permissions  data-driven RBAC, seeded per organisation type
--  * organisation_members many users per organisation, many orgs per user
--  * scope_grants         limit a member to particular projects / sites / ...
--  * organisation_invitations + RPCs: invite, accept, change role, remove
--  * org_audit_log        who changed membership and when
--  * supplier_bank_accounts  bank details out of companies (copy, kept in sync)
--  * projects.organisation_id + additive read policy for team members
--
-- Existing access rules are untouched: companies.id = auth.uid() still works
-- everywhere. Nothing is dropped or overwritten.
-- Undo: supabase/rollback/phase1b_undo.sql
-- ============================================================================

-- ------------------------------------------------------------ organisations
CREATE TABLE IF NOT EXISTS public.organisations (
  id           uuid PRIMARY KEY,                  -- = companies.id for migrated rows
  org_type     text NOT NULL CHECK (org_type IN ('platform','supplier','buyer','contractor','developer',
                                                 'fm','interior','resident_household')),
  name         text NOT NULL,
  legal_name   text,
  gstin        text,
  pan_number   text,
  state_code   text,
  email        text,
  phone        text,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','suspended','closed')),
  company_id   uuid UNIQUE REFERENCES public.companies(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE INDEX IF NOT EXISTS organisations_type_idx ON public.organisations(org_type);

-- ------------------------------------------------------------- permissions
CREATE TABLE IF NOT EXISTS public.permissions (
  code        text PRIMARY KEY,
  description text NOT NULL
);
CREATE TABLE IF NOT EXISTS public.roles (
  code        text PRIMARY KEY,
  name        text NOT NULL,
  org_types   text[] NOT NULL,          -- org types this role can be given in
  description text,
  is_owner    boolean NOT NULL DEFAULT false,
  sort_order  int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_code       text NOT NULL REFERENCES public.roles(code) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES public.permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

INSERT INTO public.permissions(code, description) VALUES
 ('org.manage',          'Edit organisation profile and settings'),
 ('members.manage',      'Invite, remove and change roles of members'),
 ('billing.manage',      'Bank details, payments and invoices'),
 ('projects.view',       'See projects'),
 ('projects.manage',     'Create and edit projects, phases and budgets'),
 ('sites.manage',        'Create and edit sites and buildings'),
 ('boq.manage',          'Upload and edit BOQs / BoMs'),
 ('rfq.create',          'Create RFQs and invite suppliers'),
 ('quotes.compare',      'Compare and shortlist quotations'),
 ('requisition.create',  'Raise purchase requisitions'),
 ('po.approve',          'Approve requisitions and purchase orders'),
 ('orders.place',        'Place orders and pay'),
 ('orders.view',         'See orders and deliveries'),
 ('catalog.manage',      'Manage own products, offers and prices'),
 ('inventory.manage',    'Manage stock and warehouses'),
 ('quotes.submit',       'Respond to RFQs with quotations'),
 ('fulfilment.manage',   'Accept orders and update shipments'),
 ('settlements.view',    'See settlement reports'),
 ('community.manage',    'Run community shopping portals'),
 ('platform.admin',      'Platform administration')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.roles(code, name, org_types, is_owner, sort_order, description) VALUES
 ('owner',            'Owner',              ARRAY['supplier','buyer','contractor','developer','fm','interior','resident_household'], true, 1, 'Full control including members and billing'),
 ('admin',            'Administrator',      ARRAY['supplier','buyer','contractor','developer','fm','interior'], false, 2, 'Everything except removing owners'),
 ('procurement_manager','Procurement manager',ARRAY['buyer','contractor','developer','fm','interior'], false, 3, 'Runs RFQs and approves purchase orders'),
 ('project_manager',  'Project manager',    ARRAY['buyer','contractor','developer','interior'], false, 4, 'Manages assigned projects and raises requisitions'),
 ('site_engineer',    'Site engineer',      ARRAY['buyer','contractor','developer','interior'], false, 5, 'Raises requisitions and confirms deliveries on assigned sites'),
 ('facility_manager', 'Facility manager',   ARRAY['buyer','fm'], false, 6, 'Buys for assigned sites and buildings'),
 ('finance',          'Finance',            ARRAY['supplier','buyer','contractor','developer','fm','interior'], false, 7, 'Payments, invoices and reports'),
 ('sales',            'Sales',              ARRAY['supplier'], false, 8, 'Quotes and orders'),
 ('catalogue_manager','Catalogue manager',  ARRAY['supplier'], false, 9, 'Products, offers and stock'),
 ('dispatch',         'Dispatch',           ARRAY['supplier'], false, 10, 'Order acceptance and shipments'),
 ('viewer',           'Viewer',             ARRAY['supplier','buyer','contractor','developer','fm','interior'], false, 11, 'Read-only'),
 ('household_member', 'Household member',   ARRAY['resident_household'], false, 12, 'Shops for the household'),
 ('platform_admin',   'Platform admin',     ARRAY['platform'], true, 20, 'Runs the platform'),
 ('platform_staff',   'Platform staff',     ARRAY['platform'], false, 21, 'Operations staff')
ON CONFLICT (code) DO NOTHING;

WITH m(role, perms) AS (VALUES
 ('owner',              ARRAY['org.manage','members.manage','billing.manage','projects.view','projects.manage','sites.manage','boq.manage','rfq.create','quotes.compare','requisition.create','po.approve','orders.place','orders.view','catalog.manage','inventory.manage','quotes.submit','fulfilment.manage','settlements.view','community.manage']),
 ('admin',              ARRAY['org.manage','members.manage','projects.view','projects.manage','sites.manage','boq.manage','rfq.create','quotes.compare','requisition.create','po.approve','orders.place','orders.view','catalog.manage','inventory.manage','quotes.submit','fulfilment.manage','settlements.view','community.manage']),
 ('procurement_manager',ARRAY['projects.view','boq.manage','rfq.create','quotes.compare','requisition.create','po.approve','orders.place','orders.view']),
 ('project_manager',    ARRAY['projects.view','projects.manage','boq.manage','rfq.create','quotes.compare','requisition.create','orders.view']),
 ('site_engineer',      ARRAY['projects.view','boq.manage','requisition.create','orders.view']),
 ('facility_manager',   ARRAY['projects.view','sites.manage','requisition.create','orders.place','orders.view']),
 ('finance',            ARRAY['billing.manage','orders.view','settlements.view','projects.view']),
 ('sales',              ARRAY['quotes.submit','orders.view']),
 ('catalogue_manager',  ARRAY['catalog.manage','inventory.manage']),
 ('dispatch',           ARRAY['fulfilment.manage','orders.view','inventory.manage']),
 ('viewer',             ARRAY['projects.view','orders.view']),
 ('household_member',   ARRAY['orders.place','orders.view']),
 ('platform_admin',     ARRAY['platform.admin','org.manage','members.manage']),
 ('platform_staff',     ARRAY['platform.admin']))
INSERT INTO public.role_permissions(role_code, permission_code)
SELECT m.role, unnest(m.perms) FROM m
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------- members
CREATE TABLE IF NOT EXISTS public.organisation_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL,
  role_code       text NOT NULL REFERENCES public.roles(code),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','removed')),
  invited_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, user_id)
);
CREATE INDEX IF NOT EXISTS organisation_members_user_idx ON public.organisation_members(user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.scope_grants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id   uuid NOT NULL REFERENCES public.organisation_members(id) ON DELETE CASCADE,
  scope_type  text NOT NULL CHECK (scope_type IN ('project','site','building','community')),
  scope_id    uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (member_id, scope_type, scope_id)
);
CREATE INDEX IF NOT EXISTS scope_grants_scope_idx ON public.scope_grants(scope_type, scope_id);

CREATE TABLE IF NOT EXISTS public.organisation_invitations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  email           text NOT NULL,
  role_code       text NOT NULL REFERENCES public.roles(code),
  scopes          jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{"scope_type":"project","scope_id":"..."}]
  token           uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked','expired')),
  invited_by      uuid NOT NULL,
  expires_at      timestamptz NOT NULL DEFAULT now() + interval '14 days',
  accepted_by     uuid,
  accepted_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS organisation_invitations_one_pending
  ON public.organisation_invitations(organisation_id, lower(email)) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.org_audit_log (
  id              bigserial PRIMARY KEY,
  organisation_id uuid,
  actor_id        uuid,
  action          text NOT NULL,
  target          text,
  details         jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------- supplier bank accounts
CREATE TABLE IF NOT EXISTS public.supplier_bank_accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  account_holder  text,
  account_number  text,
  ifsc            text,
  bank_name       text,
  is_primary      boolean NOT NULL DEFAULT true,
  verified        boolean NOT NULL DEFAULT false,
  source          text NOT NULL DEFAULT 'manual' CHECK (source IN ('legacy_company','manual')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_bank_one_legacy
  ON public.supplier_bank_accounts(organisation_id) WHERE source = 'legacy_company';

-- --------------------------------------------------- permission functions
-- Platform admins (existing rules) count as having every permission.
CREATE OR REPLACE FUNCTION public.has_permission(p_org uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM organisation_members m
      JOIN organisations o ON o.id = m.organisation_id AND o.status = 'active' AND o.deleted_at IS NULL
      JOIN role_permissions rp ON rp.role_code = m.role_code
      WHERE m.organisation_id = p_org AND m.user_id = auth.uid() AND m.status = 'active'
        AND rp.permission_code = p_permission));
$$;

CREATE OR REPLACE FUNCTION public.is_org_member(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM organisation_members
    WHERE organisation_id = p_org AND user_id = auth.uid() AND status = 'active');
$$;

-- A member with no grants of a scope type sees everything of that type in
-- the organisation; once any grant of that type exists, only those.
CREATE OR REPLACE FUNCTION public.has_scope(p_org uuid, p_scope_type text, p_scope_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_platform_admin() OR EXISTS (
    SELECT 1 FROM organisation_members m
    WHERE m.organisation_id = p_org AND m.user_id = auth.uid() AND m.status = 'active'
      AND (NOT EXISTS (SELECT 1 FROM scope_grants g WHERE g.member_id = m.id AND g.scope_type = p_scope_type)
           OR EXISTS (SELECT 1 FROM scope_grants g WHERE g.member_id = m.id
                        AND g.scope_type = p_scope_type AND g.scope_id = p_scope_id)));
$$;

CREATE OR REPLACE FUNCTION public.my_organisations()
RETURNS TABLE (organisation_id uuid, name text, org_type text, role_code text, role_name text, permissions text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.org_type, m.role_code, r.name,
         ARRAY(SELECT permission_code FROM role_permissions WHERE role_code = m.role_code ORDER BY 1)
  FROM organisation_members m
  JOIN organisations o ON o.id = m.organisation_id AND o.deleted_at IS NULL
  JOIN roles r ON r.code = m.role_code
  WHERE m.user_id = auth.uid() AND m.status = 'active'
  ORDER BY (o.id = auth.uid()) DESC, o.name;
$$;

-- ------------------------------------------------------ membership RPCs
CREATE OR REPLACE FUNCTION public.org_log(p_org uuid, p_action text, p_target text, p_details jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO org_audit_log(organisation_id, actor_id, action, target, details)
  VALUES (p_org, auth.uid(), p_action, p_target, p_details);
$$;

CREATE OR REPLACE FUNCTION public.check_role_for_org(p_org uuid, p_role text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE t text; ok boolean;
BEGIN
  SELECT org_type INTO t FROM organisations WHERE id = p_org;
  SELECT t = ANY(org_types) INTO ok FROM roles WHERE code = p_role;
  IF NOT coalesce(ok,false) THEN
    RAISE EXCEPTION 'Role % is not available for this type of organisation', p_role USING ERRCODE = 'check_violation';
  END IF;
  IF p_role IN (SELECT code FROM roles WHERE is_owner) AND NOT (
       public.is_platform_admin()
       OR EXISTS (SELECT 1 FROM organisation_members m JOIN roles r ON r.code = m.role_code
                  WHERE m.organisation_id = p_org AND m.user_id = auth.uid() AND m.status='active' AND r.is_owner)) THEN
    RAISE EXCEPTION 'Only an owner can grant the owner role' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.invite_member(p_org uuid, p_email text, p_role text, p_scopes jsonb DEFAULT '[]'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_email text := lower(btrim(p_email));
BEGIN
  IF NOT public.has_permission(p_org, 'members.manage') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Invalid email'; END IF;
  PERFORM public.check_role_for_org(p_org, p_role);
  IF jsonb_typeof(p_scopes) <> 'array' THEN RAISE EXCEPTION 'scopes must be an array'; END IF;
  UPDATE organisation_invitations SET status = 'revoked'
   WHERE organisation_id = p_org AND lower(email) = v_email AND status = 'pending';
  INSERT INTO organisation_invitations(organisation_id, email, role_code, scopes, invited_by)
  VALUES (p_org, v_email, p_role, p_scopes, auth.uid()) RETURNING id INTO v_id;
  PERFORM public.org_log(p_org, 'member.invited', v_email, jsonb_build_object('role', p_role, 'scopes', p_scopes));
  RETURN v_id;
END $$;

-- Accept by token; the signed-in user's email must match the invitation.
CREATE OR REPLACE FUNCTION public.accept_invitation(p_token uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i record; v_email text; v_member uuid; s jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
  SELECT * INTO i FROM organisation_invitations WHERE token = p_token FOR UPDATE;
  IF i.id IS NULL OR i.status <> 'pending' THEN RAISE EXCEPTION 'Invitation not found or already used'; END IF;
  IF i.expires_at < now() THEN
    UPDATE organisation_invitations SET status = 'expired' WHERE id = i.id;
    RAISE EXCEPTION 'Invitation has expired';
  END IF;
  IF v_email IS DISTINCT FROM lower(i.email) THEN
    RAISE EXCEPTION 'This invitation was sent to a different email address' USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO organisation_members(organisation_id, user_id, role_code, invited_by)
  VALUES (i.organisation_id, auth.uid(), i.role_code, i.invited_by)
  ON CONFLICT (organisation_id, user_id) DO UPDATE
    SET role_code = EXCLUDED.role_code, status = 'active', updated_at = now()
  RETURNING id INTO v_member;

  DELETE FROM scope_grants WHERE member_id = v_member;
  FOR s IN SELECT * FROM jsonb_array_elements(i.scopes) LOOP
    INSERT INTO scope_grants(member_id, scope_type, scope_id)
    VALUES (v_member, s->>'scope_type', (s->>'scope_id')::uuid) ON CONFLICT DO NOTHING;
  END LOOP;

  UPDATE organisation_invitations SET status='accepted', accepted_by=auth.uid(), accepted_at=now() WHERE id = i.id;
  PERFORM public.org_log(i.organisation_id, 'member.joined', v_email, jsonb_build_object('role', i.role_code));
  RETURN i.organisation_id;
END $$;

CREATE OR REPLACE FUNCTION public.owner_count(p_org uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM organisation_members m JOIN roles r ON r.code = m.role_code
  WHERE m.organisation_id = p_org AND m.status = 'active' AND r.is_owner;
$$;

CREATE OR REPLACE FUNCTION public.change_member_role(p_member uuid, p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m record; was_owner boolean;
BEGIN
  SELECT * INTO m FROM organisation_members WHERE id = p_member FOR UPDATE;
  IF m.id IS NULL OR NOT public.has_permission(m.organisation_id, 'members.manage') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.check_role_for_org(m.organisation_id, p_role);
  SELECT is_owner INTO was_owner FROM roles WHERE code = m.role_code;
  IF was_owner THEN
    PERFORM public.check_role_for_org(m.organisation_id, m.role_code);  -- only owners may demote owners
    IF NOT (SELECT is_owner FROM roles WHERE code = p_role) AND public.owner_count(m.organisation_id) <= 1 THEN
      RAISE EXCEPTION 'An organisation must keep at least one owner';
    END IF;
  END IF;
  UPDATE organisation_members SET role_code = p_role, updated_at = now() WHERE id = p_member;
  PERFORM public.org_log(m.organisation_id, 'member.role_changed', m.user_id::text,
                         jsonb_build_object('from', m.role_code, 'to', p_role));
END $$;

CREATE OR REPLACE FUNCTION public.remove_member(p_member uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM organisation_members WHERE id = p_member FOR UPDATE;
  IF m.id IS NULL THEN RAISE EXCEPTION 'Not found'; END IF;
  IF NOT (public.has_permission(m.organisation_id, 'members.manage') OR m.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (SELECT is_owner FROM roles WHERE code = m.role_code) THEN
    IF m.user_id <> auth.uid() THEN PERFORM public.check_role_for_org(m.organisation_id, m.role_code); END IF;
    IF public.owner_count(m.organisation_id) <= 1 THEN
      RAISE EXCEPTION 'An organisation must keep at least one owner';
    END IF;
  END IF;
  UPDATE organisation_members SET status = 'removed', updated_at = now() WHERE id = p_member;
  DELETE FROM scope_grants WHERE member_id = p_member;
  PERFORM public.org_log(m.organisation_id, 'member.removed', m.user_id::text, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.set_member_scopes(p_member uuid, p_scope_type text, p_scope_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM organisation_members WHERE id = p_member;
  IF m.id IS NULL OR NOT public.has_permission(m.organisation_id, 'members.manage') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM scope_grants WHERE member_id = p_member AND scope_type = p_scope_type;
  INSERT INTO scope_grants(member_id, scope_type, scope_id)
  SELECT p_member, p_scope_type, unnest(coalesce(p_scope_ids, '{}'));
  PERFORM public.org_log(m.organisation_id, 'member.scopes_set', m.user_id::text,
                         jsonb_build_object('type', p_scope_type, 'ids', p_scope_ids));
END $$;

-- -------------------------------------------- companies -> organisations sync
CREATE OR REPLACE FUNCTION public.org_type_for_company(p_role text, p_is_vendor boolean)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_role = 'admin' THEN 'platform'
              WHEN p_role = 'seller' OR coalesce(p_is_vendor,false) THEN 'supplier'
              ELSE 'buyer' END;
$$;

CREATE OR REPLACE FUNCTION public.companies_to_organisations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_type text := public.org_type_for_company(NEW.role, NEW.is_vendor);
        v_status text := CASE WHEN NEW.status IN ('pending','active','suspended','closed') THEN NEW.status ELSE 'active' END;
BEGIN
  INSERT INTO organisations(id, org_type, name, legal_name, gstin, pan_number, state_code, email, phone, status, company_id)
  VALUES (NEW.id, v_type, coalesce(NULLIF(NEW.name,''), NEW.legal_name, 'Unnamed'), NEW.legal_name, NEW.gstin,
          NEW.pan_number, NEW.state_code, NEW.email, NEW.phone, v_status, NEW.id)
  ON CONFLICT (id) DO UPDATE SET
    -- a buyer org that was re-typed (developer, fm...) keeps its new type
    org_type   = CASE WHEN organisations.org_type IN ('buyer','supplier','platform') THEN EXCLUDED.org_type
                      ELSE organisations.org_type END,
    name = EXCLUDED.name, legal_name = EXCLUDED.legal_name, gstin = EXCLUDED.gstin,
    pan_number = EXCLUDED.pan_number, state_code = EXCLUDED.state_code, email = EXCLUDED.email,
    phone = EXCLUDED.phone, status = EXCLUDED.status, updated_at = now();

  INSERT INTO organisation_members(organisation_id, user_id, role_code)
  VALUES (NEW.id, NEW.id, CASE WHEN v_type = 'platform' THEN 'platform_admin' ELSE 'owner' END)
  ON CONFLICT (organisation_id, user_id) DO NOTHING;

  IF NEW.bank_account_number IS NOT NULL AND btrim(NEW.bank_account_number) <> '' THEN
    INSERT INTO supplier_bank_accounts(organisation_id, account_holder, account_number, ifsc, bank_name, verified, source)
    VALUES (NEW.id, NEW.bank_account_holder_name, NEW.bank_account_number, NEW.bank_ifsc, NEW.bank_name,
            coalesce(NEW.bank_verified,false), 'legacy_company')
    ON CONFLICT (organisation_id) WHERE source = 'legacy_company' DO UPDATE SET
      account_holder = EXCLUDED.account_holder, account_number = EXCLUDED.account_number,
      ifsc = EXCLUDED.ifsc, bank_name = EXCLUDED.bank_name, verified = EXCLUDED.verified, updated_at = now();
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_companies_to_organisations ON public.companies;
CREATE TRIGGER trg_companies_to_organisations
  AFTER INSERT OR UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.companies_to_organisations();

-- ---------------------------------------------------------------- back-fill
INSERT INTO public.organisations(id, org_type, name, legal_name, gstin, pan_number, state_code, email, phone, status, company_id)
SELECT c.id, public.org_type_for_company(c.role, c.is_vendor),
       coalesce(NULLIF(c.name,''), c.legal_name, 'Unnamed'), c.legal_name, c.gstin, c.pan_number, c.state_code,
       c.email, c.phone,
       CASE WHEN c.status IN ('pending','active','suspended','closed') THEN c.status ELSE 'active' END, c.id
FROM public.companies c
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.organisation_members(organisation_id, user_id, role_code)
SELECT c.id, c.id, CASE WHEN public.org_type_for_company(c.role, c.is_vendor) = 'platform' THEN 'platform_admin' ELSE 'owner' END
FROM public.companies c
ON CONFLICT (organisation_id, user_id) DO NOTHING;

-- The platform itself, with every admin_users row as a member
INSERT INTO public.organisations(id, org_type, name, status)
VALUES ('00000000-0000-0000-0000-0000000000f0'::uuid, 'platform', 'Platform', 'active')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisation_members(organisation_id, user_id, role_code)
SELECT '00000000-0000-0000-0000-0000000000f0'::uuid, a.id,
       CASE WHEN coalesce(a.is_super_admin,false) THEN 'platform_admin' ELSE 'platform_staff' END
FROM public.admin_users a WHERE a.status = 'active'
ON CONFLICT (organisation_id, user_id) DO NOTHING;

INSERT INTO public.supplier_bank_accounts(organisation_id, account_holder, account_number, ifsc, bank_name, verified, source)
SELECT c.id, c.bank_account_holder_name, c.bank_account_number, c.bank_ifsc, c.bank_name, coalesce(c.bank_verified,false), 'legacy_company'
FROM public.companies c
WHERE c.bank_account_number IS NOT NULL AND btrim(c.bank_account_number) <> ''
ON CONFLICT (organisation_id) WHERE source = 'legacy_company' DO NOTHING;

-- ----------------------------------------------------------------- projects
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS organisation_id uuid REFERENCES public.organisations(id);
UPDATE public.projects p SET organisation_id = p.buyer_id
 WHERE p.organisation_id IS NULL AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = p.buyer_id);
CREATE INDEX IF NOT EXISTS projects_organisation_idx ON public.projects(organisation_id);

CREATE OR REPLACE FUNCTION public.projects_set_organisation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.organisation_id IS NULL THEN
    NEW.organisation_id := (SELECT id FROM organisations WHERE id = NEW.buyer_id);
  ELSIF TG_OP = 'INSERT' AND NOT public.is_privileged_context()
        AND NOT public.has_permission(NEW.organisation_id, 'projects.manage') THEN
    RAISE EXCEPTION 'Not allowed to create projects for this organisation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_projects_set_organisation ON public.projects;
CREATE TRIGGER trg_projects_set_organisation
  BEFORE INSERT OR UPDATE OF organisation_id, buyer_id ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.projects_set_organisation();

-- Additional (permissive) policies: team members can see their organisation's
-- projects within their scope. Existing owner policies remain as they are.
DROP POLICY IF EXISTS "org members view projects" ON public.projects;
CREATE POLICY "org members view projects" ON public.projects FOR SELECT
  USING (organisation_id IS NOT NULL AND public.has_permission(organisation_id, 'projects.view')
         AND public.has_scope(organisation_id, 'project', id));
DROP POLICY IF EXISTS "org members edit projects" ON public.projects;
CREATE POLICY "org members edit projects" ON public.projects FOR UPDATE
  USING (organisation_id IS NOT NULL AND public.has_permission(organisation_id, 'projects.manage')
         AND public.has_scope(organisation_id, 'project', id))
  WITH CHECK (organisation_id IS NOT NULL AND public.has_permission(organisation_id, 'projects.manage'));

-- ---------------------------------------------------------------------- RLS
ALTER TABLE public.organisations            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_members     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scope_grants             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_audit_log            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_bank_accounts   ENABLE ROW LEVEL SECURITY;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['permissions','roles','role_permissions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "read" ON public.%I FOR SELECT USING (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS "admin write" ON public.%I', t);
    EXECUTE format('CREATE POLICY "admin write" ON public.%I FOR ALL USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin())', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "members read org" ON public.organisations;
CREATE POLICY "members read org" ON public.organisations FOR SELECT
  USING (public.is_org_member(id) OR public.is_platform_admin());
DROP POLICY IF EXISTS "public read active suppliers" ON public.organisations;
CREATE POLICY "public read active suppliers" ON public.organisations FOR SELECT
  USING (org_type = 'supplier' AND status = 'active' AND deleted_at IS NULL);
DROP POLICY IF EXISTS "managers update org" ON public.organisations;
CREATE POLICY "managers update org" ON public.organisations FOR UPDATE
  USING (public.has_permission(id, 'org.manage')) WITH CHECK (public.has_permission(id, 'org.manage'));
DROP POLICY IF EXISTS "admin manage orgs" ON public.organisations;
CREATE POLICY "admin manage orgs" ON public.organisations FOR ALL
  USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());

-- Members can see their colleagues; changes only through the RPCs above.
DROP POLICY IF EXISTS "members read members" ON public.organisation_members;
CREATE POLICY "members read members" ON public.organisation_members FOR SELECT
  USING (user_id = auth.uid() OR public.is_org_member(organisation_id) OR public.is_platform_admin());
DROP POLICY IF EXISTS "members read scopes" ON public.scope_grants;
CREATE POLICY "members read scopes" ON public.scope_grants FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.organisation_members m WHERE m.id = member_id
                 AND (m.user_id = auth.uid() OR public.has_permission(m.organisation_id, 'members.manage'))));
DROP POLICY IF EXISTS "managers read invitations" ON public.organisation_invitations;
CREATE POLICY "managers read invitations" ON public.organisation_invitations FOR SELECT
  USING (public.has_permission(organisation_id, 'members.manage'));
DROP POLICY IF EXISTS "managers read audit" ON public.org_audit_log;
CREATE POLICY "managers read audit" ON public.org_audit_log FOR SELECT
  USING (public.has_permission(organisation_id, 'members.manage'));

DROP POLICY IF EXISTS "billing read bank" ON public.supplier_bank_accounts;
CREATE POLICY "billing read bank" ON public.supplier_bank_accounts FOR SELECT
  USING (public.has_permission(organisation_id, 'billing.manage'));
DROP POLICY IF EXISTS "billing write bank" ON public.supplier_bank_accounts;
CREATE POLICY "billing write bank" ON public.supplier_bank_accounts FOR ALL
  USING (public.has_permission(organisation_id, 'billing.manage') AND source = 'manual')
  WITH CHECK (public.has_permission(organisation_id, 'billing.manage') AND source = 'manual' AND verified = false);

-- Owner-row protection: direct writes to members/scopes/invitations/audit go
-- through SECURITY DEFINER functions only.
REVOKE INSERT, UPDATE, DELETE ON public.organisation_members, public.scope_grants,
       public.organisation_invitations, public.org_audit_log FROM anon, authenticated;
GRANT SELECT ON public.organisations, public.permissions, public.roles, public.role_permissions,
       public.organisation_members, public.scope_grants, public.organisation_invitations,
       public.org_audit_log TO authenticated;
GRANT SELECT ON public.organisations, public.roles, public.permissions, public.role_permissions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.supplier_bank_accounts TO authenticated;
GRANT UPDATE ON public.organisations TO authenticated;

REVOKE EXECUTE ON FUNCTION public.org_log(uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_role_for_org(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_permission(uuid,text), public.is_org_member(uuid),
      public.has_scope(uuid,text,uuid), public.my_organisations(), public.invite_member(uuid,text,text,jsonb),
      public.accept_invitation(uuid), public.change_member_role(uuid,text), public.remove_member(uuid),
      public.set_member_scopes(uuid,text,uuid[]), public.owner_count(uuid) TO authenticated;
