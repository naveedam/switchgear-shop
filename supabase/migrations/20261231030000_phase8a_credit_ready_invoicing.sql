-- Phase 8a — Credit-ready invoicing: seller MSME/KYC, buyer credit profiles, TReDS-ready invoices
-- Groundwork for credit-terms checkout (8b) and the TReDS connector (9). Adds only.

-- ------------------------------------------------------------ seller KYC (companies = sellers)
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS udyam_number         text,
  ADD COLUMN IF NOT EXISTS msme_category        text,
  ADD COLUMN IF NOT EXISTS accepts_credit_terms boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_credit_days      integer,
  ADD COLUMN IF NOT EXISTS treds_platforms      text[] NOT NULL DEFAULT '{}';
DO $$ BEGIN
  ALTER TABLE public.companies ADD CONSTRAINT companies_msme_category_chk
    CHECK (msme_category IS NULL OR msme_category IN ('micro','small','medium','not_msme'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.companies ADD CONSTRAINT companies_udyam_chk
    CHECK (udyam_number IS NULL OR udyam_number ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.companies ADD CONSTRAINT companies_credit_days_chk
    CHECK (max_credit_days IS NULL OR max_credit_days BETWEEN 0 AND 180);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------------------ buyer credit profiles
CREATE TABLE IF NOT EXISTS public.buyer_credit_profiles (
  organisation_id   uuid PRIMARY KEY REFERENCES public.organisations(id) ON DELETE CASCADE,
  status            text NOT NULL DEFAULT 'applied'
                    CHECK (status IN ('applied','approved','rejected','suspended')),
  turnover_band     text CHECK (turnover_band IN ('under_50cr','50_250cr','over_250cr')),
  requested_limit   numeric(14,2),
  requested_days    integer CHECK (requested_days BETWEEN 0 AND 180),
  credit_limit      numeric(14,2),
  max_credit_days   integer CHECK (max_credit_days BETWEEN 0 AND 180),
  treds_registered  boolean NOT NULL DEFAULT false,
  treds_platform    text CHECK (treds_platform IN ('RXIL','M1xchange','Invoicemart','C2treds','Other')),
  treds_buyer_ref   text,
  finance_contact   text,
  applied_by        uuid,
  applied_at        timestamptz NOT NULL DEFAULT now(),
  decided_by        uuid,
  decided_at        timestamptz,
  decision_note     text,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.buyer_credit_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buyer_credit_profiles FROM anon, authenticated;
DROP POLICY IF EXISTS bcp_read ON public.buyer_credit_profiles;
CREATE POLICY bcp_read ON public.buyer_credit_profiles FOR SELECT TO authenticated
  USING (public.is_org_member(organisation_id) OR public.is_platform_admin());
GRANT SELECT ON public.buyer_credit_profiles TO authenticated;

-- ------------------------------------------------------------ TReDS-ready invoices
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS seller_order_id   uuid REFERENCES public.seller_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS purchase_order_id uuid REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS buyer_org_id      uuid REFERENCES public.organisations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS credit_days       integer,
  ADD COLUMN IF NOT EXISTS buyer_acceptance  text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS accepted_by       uuid,
  ADD COLUMN IF NOT EXISTS accepted_at       timestamptz,
  ADD COLUMN IF NOT EXISTS dispute_reason    text,
  ADD COLUMN IF NOT EXISTS treds_status      text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS treds_platform    text,
  ADD COLUMN IF NOT EXISTS treds_ref         text,
  ADD COLUMN IF NOT EXISTS treds_updated_at  timestamptz;
DO $$ BEGIN
  ALTER TABLE public.invoices ADD CONSTRAINT invoices_acceptance_chk
    CHECK (buyer_acceptance IN ('not_required','pending','accepted','disputed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.invoices ADD CONSTRAINT invoices_treds_status_chk
    CHECK (treds_status IN ('not_applicable','eligible','uploaded','accepted','financed','settled','rejected'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS invoices_buyer_org_idx ON public.invoices(buyer_org_id) WHERE buyer_org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS invoices_treds_idx ON public.invoices(treds_status) WHERE treds_status <> 'not_applicable';

-- ------------------------------------------------------------ helpers
-- Can the signed-in user act for this seller company? (member of its organisation with billing rights)
CREATE OR REPLACE FUNCTION public.can_manage_seller_billing(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_platform_admin() OR p_company = auth.uid() OR EXISTS (
    SELECT 1 FROM organisations o WHERE o.company_id = p_company AND o.deleted_at IS NULL
      AND public.has_permission(o.id, 'billing.manage'));
$$;

-- Is this invoice eligible for TReDS? MSME seller + credit-approved, TReDS-registered buyer + accepted.
CREATE OR REPLACE FUNCTION public.invoice_treds_eligible(p_invoice uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM invoices i
    JOIN companies s ON s.id = i.seller_id
    JOIN buyer_credit_profiles b ON b.organisation_id = i.buyer_org_id
    WHERE i.id = p_invoice
      AND s.msme_category IN ('micro','small','medium') AND s.udyam_number IS NOT NULL
      AND b.status = 'approved' AND b.treds_registered
      AND i.buyer_acceptance = 'accepted' AND coalesce(i.credit_days, 0) > 0);
$$;

-- ------------------------------------------------------------ seller: KYC
CREATE OR REPLACE FUNCTION public.set_seller_credit_kyc(p_company uuid, p_udyam text, p_category text,
  p_accepts boolean, p_max_days integer, p_platforms text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u text := nullif(upper(trim(coalesce(p_udyam,''))), '');
BEGIN
  IF NOT public.can_manage_seller_billing(p_company) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF u IS NOT NULL AND u !~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$' THEN
    RAISE EXCEPTION 'Udyam number should look like UDYAM-KR-03-0012345';
  END IF;
  IF p_accepts AND (p_max_days IS NULL OR p_max_days < 1) THEN RAISE EXCEPTION 'Set the longest credit period you accept'; END IF;
  UPDATE companies SET udyam_number = u, msme_category = nullif(p_category,''),
         accepts_credit_terms = coalesce(p_accepts,false),
         max_credit_days = CASE WHEN p_accepts THEN p_max_days END,
         treds_platforms = coalesce((SELECT array_agg(DISTINCT x) FROM unnest(p_platforms) x
                                     WHERE x IN ('RXIL','M1xchange','Invoicemart','C2treds','Other')), '{}'),
         updated_at = now()
   WHERE id = p_company;
  RETURN (SELECT jsonb_build_object('udyam_number', udyam_number, 'msme_category', msme_category,
            'accepts_credit_terms', accepts_credit_terms, 'max_credit_days', max_credit_days,
            'treds_platforms', treds_platforms) FROM companies WHERE id = p_company);
END $$;

CREATE OR REPLACE FUNCTION public.seller_credit_kyc(p_company uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_manage_seller_billing(p_company) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN (SELECT jsonb_build_object('udyam_number', udyam_number, 'msme_category', msme_category,
            'accepts_credit_terms', accepts_credit_terms, 'max_credit_days', max_credit_days,
            'treds_platforms', treds_platforms, 'gstin', gstin, 'gst_verified', gst_verified,
            'bank_verified', bank_verified) FROM companies WHERE id = p_company);
END $$;

-- ------------------------------------------------------------ buyer: apply for credit terms
CREATE OR REPLACE FUNCTION public.apply_for_credit(p_org uuid, p_turnover text, p_limit numeric, p_days integer,
  p_treds boolean, p_platform text, p_treds_ref text, p_contact text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cur buyer_credit_profiles;
BEGIN
  IF NOT public.has_permission(p_org, 'billing.manage') THEN RAISE EXCEPTION 'Only your finance or admin users can apply'; END IF;
  IF p_limit IS NULL OR p_limit <= 0 THEN RAISE EXCEPTION 'Enter the credit limit you need'; END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 180 THEN RAISE EXCEPTION 'Credit period must be 1 to 180 days'; END IF;
  IF p_treds AND p_platform IS NULL THEN RAISE EXCEPTION 'Choose your TReDS platform'; END IF;
  SELECT * INTO cur FROM buyer_credit_profiles WHERE organisation_id = p_org;
  IF cur.status = 'approved' THEN RAISE EXCEPTION 'Credit terms are already approved; ask us to review the limit'; END IF;
  INSERT INTO buyer_credit_profiles(organisation_id, status, turnover_band, requested_limit, requested_days,
      treds_registered, treds_platform, treds_buyer_ref, finance_contact, applied_by, applied_at, updated_at)
  VALUES (p_org, 'applied', p_turnover, p_limit, p_days, coalesce(p_treds,false),
      CASE WHEN p_treds THEN p_platform END, CASE WHEN p_treds THEN nullif(trim(p_treds_ref),'') END,
      nullif(trim(p_contact),''), auth.uid(), now(), now())
  ON CONFLICT (organisation_id) DO UPDATE SET status = 'applied', turnover_band = EXCLUDED.turnover_band,
      requested_limit = EXCLUDED.requested_limit, requested_days = EXCLUDED.requested_days,
      treds_registered = EXCLUDED.treds_registered, treds_platform = EXCLUDED.treds_platform,
      treds_buyer_ref = EXCLUDED.treds_buyer_ref, finance_contact = EXCLUDED.finance_contact,
      applied_by = EXCLUDED.applied_by, applied_at = now(), decided_by = NULL, decided_at = NULL,
      decision_note = NULL, updated_at = now();
  INSERT INTO org_audit_log(organisation_id, actor_id, action, details)
  VALUES (p_org, auth.uid(), 'credit.applied', jsonb_build_object('limit', p_limit, 'days', p_days, 'treds', p_treds));
  RETURN (SELECT to_jsonb(b) FROM buyer_credit_profiles b WHERE organisation_id = p_org);
END $$;

-- ------------------------------------------------------------ admin: decide
CREATE OR REPLACE FUNCTION public.admin_decide_credit(p_org uuid, p_decision text, p_limit numeric,
  p_days integer, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF p_decision NOT IN ('approved','rejected','suspended') THEN RAISE EXCEPTION 'Unknown decision'; END IF;
  IF p_decision = 'approved' AND (p_limit IS NULL OR p_limit <= 0 OR p_days IS NULL OR p_days NOT BETWEEN 1 AND 180) THEN
    RAISE EXCEPTION 'Set a limit and a credit period to approve';
  END IF;
  UPDATE buyer_credit_profiles SET status = p_decision,
         credit_limit = CASE WHEN p_decision = 'approved' THEN p_limit ELSE credit_limit END,
         max_credit_days = CASE WHEN p_decision = 'approved' THEN p_days ELSE max_credit_days END,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note),''), updated_at = now()
   WHERE organisation_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'No application for this organisation'; END IF;
  INSERT INTO org_audit_log(organisation_id, actor_id, action, details)
  VALUES (p_org, auth.uid(), 'credit.' || p_decision, jsonb_build_object('limit', p_limit, 'days', p_days));
  RETURN (SELECT to_jsonb(b) FROM buyer_credit_profiles b WHERE organisation_id = p_org);
END $$;

CREATE OR REPLACE FUNCTION public.admin_credit_queue()
RETURNS TABLE(organisation_id uuid, org_name text, gstin text, status text, turnover_band text,
  requested_limit numeric, requested_days integer, credit_limit numeric, max_credit_days integer,
  treds_registered boolean, treds_platform text, treds_buyer_ref text, finance_contact text,
  applied_at timestamptz, decided_at timestamptz, decision_note text, outstanding numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  RETURN QUERY
  SELECT b.organisation_id, o.name, o.gstin, b.status, b.turnover_band, b.requested_limit, b.requested_days,
         b.credit_limit, b.max_credit_days, b.treds_registered, b.treds_platform, b.treds_buyer_ref,
         b.finance_contact, b.applied_at, b.decided_at, b.decision_note,
         coalesce((SELECT sum(i.total_amount) FROM invoices i WHERE i.buyer_org_id = b.organisation_id
                    AND coalesce(i.credit_days,0) > 0 AND i.treds_status <> 'settled'
                    AND i.status::text NOT IN ('paid','cancelled')), 0)
  FROM buyer_credit_profiles b JOIN organisations o ON o.id = b.organisation_id
  ORDER BY (b.status = 'applied') DESC, b.applied_at DESC;
END $$;

-- ------------------------------------------------------------ buyer: credit summary
CREATE OR REPLACE FUNCTION public.my_credit_summary(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE b buyer_credit_profiles; used numeric;
BEGIN
  IF NOT (public.is_org_member(p_org) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO b FROM buyer_credit_profiles WHERE organisation_id = p_org;
  IF b.organisation_id IS NULL THEN RETURN jsonb_build_object('status', 'none'); END IF;
  SELECT coalesce(sum(total_amount),0) INTO used FROM invoices
   WHERE buyer_org_id = p_org AND coalesce(credit_days,0) > 0 AND treds_status <> 'settled'
     AND status::text NOT IN ('paid','cancelled');
  RETURN to_jsonb(b) || jsonb_build_object('used', used,
           'available', CASE WHEN b.status = 'approved' THEN greatest(b.credit_limit - used, 0) ELSE 0 END);
END $$;

-- ------------------------------------------------------------ buyer: accept or dispute an invoice
CREATE OR REPLACE FUNCTION public.respond_to_invoice(p_invoice uuid, p_accept boolean, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i invoices;
BEGIN
  SELECT * INTO i FROM invoices WHERE id = p_invoice FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF NOT (i.buyer_id = auth.uid()
          OR (i.buyer_org_id IS NOT NULL AND public.has_permission(i.buyer_org_id, 'billing.manage'))
          OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF i.buyer_acceptance NOT IN ('pending','disputed') THEN RAISE EXCEPTION 'This invoice is not waiting for acceptance'; END IF;
  IF NOT p_accept AND nullif(trim(coalesce(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'Say what is wrong with the invoice'; END IF;
  UPDATE invoices SET buyer_acceptance = CASE WHEN p_accept THEN 'accepted' ELSE 'disputed' END,
         accepted_by = CASE WHEN p_accept THEN auth.uid() END,
         accepted_at = CASE WHEN p_accept THEN now() END,
         dispute_reason = CASE WHEN p_accept THEN NULL ELSE trim(p_reason) END,
         updated_at = now()
   WHERE id = p_invoice;
  IF p_accept AND public.invoice_treds_eligible(p_invoice) THEN
    UPDATE invoices SET treds_status = 'eligible', treds_updated_at = now() WHERE id = p_invoice AND treds_status = 'not_applicable';
  END IF;
  RETURN (SELECT jsonb_build_object('buyer_acceptance', buyer_acceptance, 'treds_status', treds_status)
          FROM invoices WHERE id = p_invoice);
END $$;

-- ------------------------------------------------------------ seller: put an invoice on credit terms
CREATE OR REPLACE FUNCTION public.set_invoice_credit_terms(p_invoice uuid, p_buyer_org uuid, p_days integer,
  p_po uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i invoices; s companies; b buyer_credit_profiles;
BEGIN
  SELECT * INTO i FROM invoices WHERE id = p_invoice FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF NOT public.can_manage_seller_billing(i.seller_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF i.buyer_acceptance = 'accepted' THEN RAISE EXCEPTION 'The buyer has already accepted this invoice'; END IF;
  SELECT * INTO s FROM companies WHERE id = i.seller_id;
  IF NOT s.accepts_credit_terms THEN RAISE EXCEPTION 'Turn on credit terms in your KYC settings first'; END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > coalesce(s.max_credit_days, 0) THEN
    RAISE EXCEPTION 'Credit period must be between 1 and % days', coalesce(s.max_credit_days, 0);
  END IF;
  SELECT * INTO b FROM buyer_credit_profiles WHERE organisation_id = p_buyer_org;
  IF b.status IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'This buyer is not approved for credit terms'; END IF;
  IF p_days > b.max_credit_days THEN RAISE EXCEPTION 'This buyer is approved for at most % days', b.max_credit_days; END IF;
  IF p_po IS NOT NULL AND NOT EXISTS (SELECT 1 FROM purchase_orders WHERE id = p_po AND organisation_id = p_buyer_org) THEN
    RAISE EXCEPTION 'That purchase order belongs to another organisation';
  END IF;
  UPDATE invoices SET buyer_org_id = p_buyer_org, credit_days = p_days, purchase_order_id = coalesce(p_po, purchase_order_id),
         due_date = coalesce(created_at, now()) + make_interval(days => p_days),
         payment_terms = 'Net ' || p_days || ' days', buyer_acceptance = 'pending',
         dispute_reason = NULL, updated_at = now()
   WHERE id = p_invoice;
  RETURN (SELECT jsonb_build_object('due_date', due_date, 'buyer_acceptance', buyer_acceptance) FROM invoices WHERE id = p_invoice);
END $$;

-- ------------------------------------------------------------ buyer: invoices on credit terms
CREATE OR REPLACE FUNCTION public.org_credit_invoices(p_org uuid)
RETURNS TABLE(id uuid, invoice_number text, seller_name text, total_amount numeric, created_at timestamptz,
  due_date timestamptz, credit_days integer, buyer_acceptance text, dispute_reason text, treds_status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_org_member(p_org) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY
  SELECT i.id, i.invoice_number, coalesce(i.seller_name, c.name), i.total_amount, i.created_at, i.due_date,
         i.credit_days, i.buyer_acceptance, i.dispute_reason, i.treds_status
  FROM invoices i LEFT JOIN companies c ON c.id = i.seller_id
  WHERE i.buyer_org_id = p_org AND coalesce(i.credit_days, 0) > 0
  ORDER BY (i.buyer_acceptance = 'pending') DESC, i.created_at DESC
  LIMIT 200;
END $$;

-- ------------------------------------------------------------ grants
REVOKE ALL ON FUNCTION public.can_manage_seller_billing(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.invoice_treds_eligible(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_seller_credit_kyc(uuid,text,text,boolean,integer,text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.seller_credit_kyc(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.apply_for_credit(uuid,text,numeric,integer,boolean,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_decide_credit(uuid,text,numeric,integer,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_credit_queue() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_credit_summary(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.respond_to_invoice(uuid,boolean,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_invoice_credit_terms(uuid,uuid,integer,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_credit_invoices(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_seller_billing(uuid), public.set_seller_credit_kyc(uuid,text,text,boolean,integer,text[]),
  public.seller_credit_kyc(uuid), public.apply_for_credit(uuid,text,numeric,integer,boolean,text,text,text),
  public.admin_decide_credit(uuid,text,numeric,integer,text), public.admin_credit_queue(), public.my_credit_summary(uuid),
  public.respond_to_invoice(uuid,boolean,text), public.org_credit_invoices(uuid), public.set_invoice_credit_terms(uuid,uuid,integer,uuid) TO authenticated;
