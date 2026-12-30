-- Undo Phase 5d (installation booking).
DROP FUNCTION IF EXISTS public.update_installation(uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.request_installation(uuid, uuid[], date, text, text, text, text, text);
DROP TABLE IF EXISTS public.installation_jobs;
DROP SEQUENCE IF EXISTS public.installation_number_seq;
