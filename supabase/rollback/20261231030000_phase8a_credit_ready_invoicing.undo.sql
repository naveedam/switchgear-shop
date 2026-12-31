-- Undo phase 8a
DROP FUNCTION IF EXISTS public.org_credit_invoices(uuid);
DROP FUNCTION IF EXISTS public.set_invoice_credit_terms(uuid,uuid,integer,uuid);
DROP FUNCTION IF EXISTS public.respond_to_invoice(uuid,boolean,text);
DROP FUNCTION IF EXISTS public.my_credit_summary(uuid);
DROP FUNCTION IF EXISTS public.admin_credit_queue();
DROP FUNCTION IF EXISTS public.admin_decide_credit(uuid,text,numeric,integer,text);
DROP FUNCTION IF EXISTS public.apply_for_credit(uuid,text,numeric,integer,boolean,text,text,text);
DROP FUNCTION IF EXISTS public.seller_credit_kyc(uuid);
DROP FUNCTION IF EXISTS public.set_seller_credit_kyc(uuid,text,text,boolean,integer,text[]);
DROP FUNCTION IF EXISTS public.invoice_treds_eligible(uuid);
DROP FUNCTION IF EXISTS public.can_manage_seller_billing(uuid);
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_acceptance_chk, DROP CONSTRAINT IF EXISTS invoices_treds_status_chk;
DROP INDEX IF EXISTS public.invoices_buyer_org_idx; DROP INDEX IF EXISTS public.invoices_treds_idx;
ALTER TABLE public.invoices DROP COLUMN IF EXISTS seller_order_id, DROP COLUMN IF EXISTS purchase_order_id,
  DROP COLUMN IF EXISTS buyer_org_id, DROP COLUMN IF EXISTS credit_days, DROP COLUMN IF EXISTS buyer_acceptance,
  DROP COLUMN IF EXISTS accepted_by, DROP COLUMN IF EXISTS accepted_at, DROP COLUMN IF EXISTS dispute_reason,
  DROP COLUMN IF EXISTS treds_status, DROP COLUMN IF EXISTS treds_platform, DROP COLUMN IF EXISTS treds_ref,
  DROP COLUMN IF EXISTS treds_updated_at;
DROP TABLE IF EXISTS public.buyer_credit_profiles;
ALTER TABLE public.companies DROP CONSTRAINT IF EXISTS companies_msme_category_chk,
  DROP CONSTRAINT IF EXISTS companies_udyam_chk, DROP CONSTRAINT IF EXISTS companies_credit_days_chk;
ALTER TABLE public.companies DROP COLUMN IF EXISTS udyam_number, DROP COLUMN IF EXISTS msme_category,
  DROP COLUMN IF EXISTS accepts_credit_terms, DROP COLUMN IF EXISTS max_credit_days, DROP COLUMN IF EXISTS treds_platforms;
