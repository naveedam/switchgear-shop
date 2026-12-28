-- Phase 2c UNDO — removes only what Phase 2c added (community stores and resident links included).
BEGIN;
DROP FUNCTION IF EXISTS public.admin_set_organisation(uuid, text, boolean, text);
DROP FUNCTION IF EXISTS public.admin_organisations(text, text);
DROP FUNCTION IF EXISTS public.community_member_list(uuid);
DROP FUNCTION IF EXISTS public.review_community_member(uuid, boolean);
DROP FUNCTION IF EXISTS public.join_community(text, text, uuid, text, text);
DROP FUNCTION IF EXISTS public.community_public(text);
DROP TABLE IF EXISTS public.community_members;
DROP TABLE IF EXISTS public.communities;
DELETE FROM public.role_permissions WHERE role_code = 'facility_manager' AND permission_code = 'community.manage';
COMMIT;
