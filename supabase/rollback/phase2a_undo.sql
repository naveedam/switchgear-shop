-- Phase 2a UNDO — removes only what Phase 2a added (sites and buildings data included).
BEGIN;
DROP FUNCTION IF EXISTS public.workspace_summary(uuid);
DROP FUNCTION IF EXISTS public.complete_onboarding(uuid, text, jsonb);
ALTER TABLE public.projects DROP COLUMN IF EXISTS site_id;
DROP TABLE IF EXISTS public.buildings;
DROP TABLE IF EXISTS public.sites;
DROP FUNCTION IF EXISTS public.buildings_set_org();
DELETE FROM public.role_permissions WHERE role_code = 'project_manager' AND permission_code = 'sites.manage';
ALTER TABLE public.organisations DROP COLUMN IF EXISTS onboarding_completed_at, DROP COLUMN IF EXISTS trades,
  DROP COLUMN IF EXISTS team_size, DROP COLUMN IF EXISTS website, DROP COLUMN IF EXISTS city, DROP COLUMN IF EXISTS segment;
COMMIT;
