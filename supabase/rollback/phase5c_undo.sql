-- Undo Phase 5c (returns). Stock already put back by returns is not reversed.
DROP FUNCTION IF EXISTS public.receive_return(uuid, jsonb);
DROP FUNCTION IF EXISTS public.update_return(uuid, text, text, text, numeric, text);
DROP FUNCTION IF EXISTS public.cancel_return(uuid);
DROP FUNCTION IF EXISTS public.request_return(uuid, jsonb, text, text, text, text[]);
DROP FUNCTION IF EXISTS public.returnable_lines(uuid);
DROP TABLE IF EXISTS public.return_items;
DROP TABLE IF EXISTS public.return_requests;
DROP SEQUENCE IF EXISTS public.return_number_seq;
