-- ============================================================================
-- Phase 6a — Community pricing (group deals)  (ADDITIVE)
--   A supplier offers a group price to one community → the community manager
--   approves it → members pledge quantities → when pledges reach the target the
--   deal unlocks and members pay the deal price at checkout until it ends.
--   Pricing goes through the existing unit_price_for / offer_price_for, so the
--   cart, checkout and place_order pick it up without other changes.
-- Undo: supabase/rollback/phase6a_undo.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.community_deals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id    uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  supplier_id     uuid NOT NULL REFERENCES public.companies(id),
  product_id      uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  offer_id        uuid REFERENCES public.supplier_offers(id) ON DELETE CASCADE,   -- null = the product's own listing
  deal_price      numeric(14,2) NOT NULL CHECK (deal_price > 0),
  list_price      numeric(14,2) NOT NULL,
  target_qty      int NOT NULL CHECK (target_qty >= 1),
  max_per_member  int CHECK (max_per_member IS NULL OR max_per_member >= 1),
  ends_at         timestamptz NOT NULL,
  status          text NOT NULL DEFAULT 'proposed'
                  CHECK (status IN ('proposed','live','unlocked','rejected','cancelled')),
  supplier_note   text,
  review_note     text,
  reviewed_by     uuid, reviewed_at timestamptz, unlocked_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS community_deals_community_idx ON public.community_deals(community_id, status);
CREATE INDEX IF NOT EXISTS community_deals_product_idx ON public.community_deals(product_id) WHERE status = 'unlocked';

CREATE TABLE IF NOT EXISTS public.community_pledges (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id    uuid NOT NULL REFERENCES public.community_deals(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL,
  quantity   int NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deal_id, user_id)
);

ALTER TABLE public.community_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_pledges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "supplier and managers read deals" ON public.community_deals;
CREATE POLICY "supplier and managers read deals" ON public.community_deals FOR SELECT
  USING (supplier_id = auth.uid() OR public.is_platform_admin() OR EXISTS (
         SELECT 1 FROM public.communities c WHERE c.id = community_id AND public.has_permission(c.organisation_id, 'community.manage')));
DROP POLICY IF EXISTS "own pledges" ON public.community_pledges;
CREATE POLICY "own pledges" ON public.community_pledges FOR SELECT USING (user_id = auth.uid() OR public.is_platform_admin());
REVOKE ALL ON public.community_deals, public.community_pledges FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.community_deals, public.community_pledges FROM authenticated;
GRANT SELECT ON public.community_deals, public.community_pledges TO authenticated;

CREATE OR REPLACE FUNCTION public.is_community_member(p_community uuid, p_user uuid DEFAULT auth.uid())
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM community_members WHERE community_id = p_community AND user_id = p_user AND status = 'active');
$$;

-- ----------------------------------------------------- supplier proposes
CREATE OR REPLACE FUNCTION public.propose_community_deal(p_community uuid, p_product uuid, p_offer uuid, p_price numeric,
                                                         p_target int, p_max int, p_ends date, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_list numeric; v_id uuid; c record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = auth.uid() AND status = 'active' AND (role = 'seller' OR is_vendor)) THEN
    RAISE EXCEPTION 'Only approved suppliers can offer deals' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM communities WHERE id = p_community AND status = 'live';
  IF c.id IS NULL THEN RAISE EXCEPTION 'Choose a live community'; END IF;
  IF p_offer IS NULL THEN
    SELECT price INTO v_list FROM products WHERE id = p_product AND vendor_id = auth.uid() AND coalesce(status,'active') = 'active';
  ELSE
    SELECT price INTO v_list FROM supplier_offers WHERE id = p_offer AND product_id = p_product AND supplier_id = auth.uid()
       AND status = 'active' AND source <> 'legacy_product';
  END IF;
  IF v_list IS NULL THEN RAISE EXCEPTION 'You don''t sell this product' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_price IS NULL OR p_price <= 0 OR p_price >= v_list THEN
    RAISE EXCEPTION 'The deal price must be below your normal price of ₹%', v_list;
  END IF;
  IF p_target IS NULL OR p_target < 1 THEN RAISE EXCEPTION 'Set a group target of at least 1'; END IF;
  IF p_max IS NOT NULL AND p_max < 1 THEN RAISE EXCEPTION 'Limit per household must be 1 or more'; END IF;
  IF p_ends IS NULL OR p_ends <= current_date OR p_ends > current_date + 120 THEN
    RAISE EXCEPTION 'Choose an end date within the next 120 days';
  END IF;
  IF EXISTS (SELECT 1 FROM community_deals WHERE community_id = p_community AND product_id = p_product
             AND offer_id IS NOT DISTINCT FROM p_offer AND status IN ('proposed','live','unlocked') AND ends_at > now()) THEN
    RAISE EXCEPTION 'You already have a deal on this product for this community';
  END IF;

  INSERT INTO community_deals(community_id, supplier_id, product_id, offer_id, deal_price, list_price, target_qty,
                              max_per_member, ends_at, supplier_note)
  VALUES (p_community, auth.uid(), p_product, p_offer, round(p_price, 2), v_list, p_target, p_max,
          (p_ends + 1)::timestamp AT TIME ZONE 'Asia/Kolkata', nullif(btrim(p_note),''))
  RETURNING id INTO v_id;

  INSERT INTO notifications(user_id, title, message, type)
  SELECT DISTINCT m.user_id, 'Group deal to review',
         format('A supplier offered a group price to %s. Approve it under Communities.', c.name), 'community_deal'
  FROM organisation_members m JOIN role_permissions rp ON rp.role_code = m.role_code AND rp.permission_code = 'community.manage'
  WHERE m.organisation_id = c.organisation_id AND m.status = 'active';
  RETURN v_id;
END $$;

-- -------------------------------------------- manager approves / supplier cancels
CREATE OR REPLACE FUNCTION public.review_community_deal(p_id uuid, p_action text, p_note text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record; v_org uuid; v_new text;
BEGIN
  SELECT * INTO d FROM community_deals WHERE id = p_id FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Deal not found'; END IF;
  SELECT organisation_id INTO v_org FROM communities WHERE id = d.community_id;

  IF p_action = 'cancel' THEN
    IF NOT (d.supplier_id = auth.uid() OR public.has_permission(v_org, 'community.manage') OR public.is_platform_admin()) THEN
      RAISE EXCEPTION 'Not your deal' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF d.status NOT IN ('proposed','live','unlocked') THEN RAISE EXCEPTION 'This deal is already %', d.status; END IF;
    v_new := 'cancelled';
  ELSE
    IF NOT (public.has_permission(v_org, 'community.manage') OR public.is_platform_admin()) THEN
      RAISE EXCEPTION 'Only the community manager can review deals' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF d.status <> 'proposed' THEN RAISE EXCEPTION 'This deal is already %', d.status; END IF;
    IF p_action = 'approve' THEN v_new := 'live';
    ELSIF p_action = 'reject' THEN
      IF coalesce(btrim(p_note),'') = '' THEN RAISE EXCEPTION 'Give the supplier a reason'; END IF;
      v_new := 'rejected';
    ELSE RAISE EXCEPTION 'Unknown action'; END IF;
  END IF;

  UPDATE community_deals SET status = v_new, review_note = coalesce(nullif(btrim(p_note),''), review_note),
         reviewed_by = CASE WHEN p_action IN ('approve','reject') THEN auth.uid() ELSE reviewed_by END,
         reviewed_at = CASE WHEN p_action IN ('approve','reject') THEN now() ELSE reviewed_at END, updated_at = now()
   WHERE id = p_id;
  IF p_action IN ('approve','reject') THEN
    INSERT INTO notifications(user_id, title, message, type)
    VALUES (d.supplier_id, 'Group deal ' || CASE v_new WHEN 'live' THEN 'approved' ELSE 'not approved' END,
            coalesce(p_note, 'Your group deal is now open for pledges.'), 'community_deal');
  END IF;
  RETURN v_new;
END $$;

-- ----------------------------------------------------------- members pledge
-- quantity 0 removes the pledge.
CREATE OR REPLACE FUNCTION public.pledge_community_deal(p_id uuid, p_qty int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record; v_total int;
BEGIN
  SELECT * INTO d FROM community_deals WHERE id = p_id FOR UPDATE;
  IF d.id IS NULL OR d.status NOT IN ('live','unlocked') OR d.ends_at <= now() THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF NOT public.is_community_member(d.community_id) THEN
    RAISE EXCEPTION 'Join the community to take part' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_qty IS NULL OR p_qty < 0 THEN RAISE EXCEPTION 'Enter a quantity'; END IF;
  IF d.max_per_member IS NOT NULL AND p_qty > d.max_per_member THEN
    RAISE EXCEPTION 'The limit is % per household', d.max_per_member;
  END IF;

  IF p_qty = 0 THEN
    DELETE FROM community_pledges WHERE deal_id = p_id AND user_id = auth.uid();
  ELSE
    INSERT INTO community_pledges(deal_id, user_id, quantity) VALUES (p_id, auth.uid(), p_qty)
    ON CONFLICT (deal_id, user_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now();
  END IF;

  SELECT coalesce(sum(quantity),0) INTO v_total FROM community_pledges WHERE deal_id = p_id;
  IF d.status = 'live' AND v_total >= d.target_qty THEN
    UPDATE community_deals SET status = 'unlocked', unlocked_at = now(), updated_at = now() WHERE id = p_id;
    INSERT INTO notifications(user_id, title, message, type)
    SELECT p.user_id, 'Group deal unlocked',
           format('The group target was reached — buy at ₹%s until %s.', d.deal_price, to_char(d.ends_at AT TIME ZONE 'Asia/Kolkata' - interval '1 day', 'DD Mon')),
           'community_deal'
    FROM community_pledges p WHERE p.deal_id = p_id
    UNION ALL SELECT d.supplier_id, 'Group deal unlocked', format('Pledges reached %s — your deal price is now live for members.', v_total), 'community_deal';
    d.status := 'unlocked';
  END IF;
  RETURN jsonb_build_object('pledged', v_total, 'target', d.target_qty, 'status', d.status);
END $$;

-- ----------------------------------------------- deals shown to a community
CREATE OR REPLACE FUNCTION public.community_deals_for(p_community uuid)
RETURNS TABLE (deal_id uuid, product_id uuid, offer_id uuid, product_name text, image text, supplier_name text,
               deal_price numeric, list_price numeric, target_qty int, pledged bigint, my_pledge int,
               max_per_member int, ends_at timestamptz, status text, supplier_note text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT d.id, d.product_id, d.offer_id, p.name, p."Images", s.name, d.deal_price, d.list_price, d.target_qty,
         (SELECT coalesce(sum(quantity),0) FROM community_pledges WHERE deal_id = d.id),
         (SELECT quantity FROM community_pledges WHERE deal_id = d.id AND user_id = auth.uid()),
         d.max_per_member, d.ends_at, d.status, d.supplier_note
  FROM community_deals d JOIN products p ON p.id = d.product_id JOIN companies s ON s.id = d.supplier_id
  WHERE d.community_id = p_community AND d.status IN ('live','unlocked') AND d.ends_at > now()
    AND (public.is_community_member(p_community) OR public.is_platform_admin() OR EXISTS (
         SELECT 1 FROM communities c WHERE c.id = p_community AND public.has_permission(c.organisation_id, 'community.manage')))
  ORDER BY d.status DESC, d.ends_at;
$$;

-- Supplier's own deals with pledge totals.
CREATE OR REPLACE FUNCTION public.my_group_deals()
RETURNS TABLE (deal_id uuid, community_name text, product_name text, deal_price numeric, list_price numeric,
               target_qty int, pledged bigint, pledgers bigint, ends_at timestamptz, status text, review_note text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT d.id, c.name, p.name, d.deal_price, d.list_price, d.target_qty,
         (SELECT coalesce(sum(quantity),0) FROM community_pledges WHERE deal_id = d.id),
         (SELECT count(*) FROM community_pledges WHERE deal_id = d.id),
         d.ends_at, CASE WHEN d.status IN ('live','unlocked','proposed') AND d.ends_at <= now() THEN 'ended' ELSE d.status END,
         d.review_note
  FROM community_deals d JOIN communities c ON c.id = d.community_id JOIN products p ON p.id = d.product_id
  WHERE d.supplier_id = auth.uid()
  ORDER BY d.created_at DESC;
$$;

-- -------------------------------------------------------------- pricing
-- Lowest unlocked community deal price this buyer qualifies for, or null.
CREATE OR REPLACE FUNCTION public.community_price_for(p_product uuid, p_offer uuid, p_buyer uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT min(d.deal_price) FROM community_deals d
  JOIN community_members m ON m.community_id = d.community_id AND m.user_id = p_buyer AND m.status = 'active'
  WHERE d.product_id = p_product AND d.offer_id IS NOT DISTINCT FROM p_offer
    AND d.status = 'unlocked' AND d.ends_at > now();
$$;

CREATE OR REPLACE FUNCTION public.unit_price_for(p_product_id uuid, p_qty integer, p_buyer_id uuid DEFAULT auth.uid())
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT p.id, p.vendor_id,
           coalesce((SELECT t.unit_price FROM public.product_price_tiers t
                     WHERE t.product_id = p.id AND t.min_qty <= p_qty
                     ORDER BY t.min_qty DESC LIMIT 1), p.price) AS price
    FROM public.products p WHERE p.id = p_product_id
  )
  SELECT CASE WHEN c.price IS NOT NULL THEN least(c.price, n.price) ELSE n.price END
  FROM (SELECT round(b.price * (1 - coalesce(r.discount_pct, 0) / 100.0), 2) AS price
        FROM base b
        LEFT JOIN public.buyer_seller_rates r
          ON r.seller_id = b.vendor_id AND r.buyer_id = p_buyer_id
         AND (r.valid_until IS NULL OR r.valid_until >= current_date)) n
  CROSS JOIN (SELECT public.community_price_for(p_product_id, NULL, p_buyer_id) AS price) c;
$$;

CREATE OR REPLACE FUNCTION public.offer_price_for(p_offer uuid, p_buyer uuid DEFAULT auth.uid())
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN c IS NOT NULL THEN least(c, n) ELSE n END FROM (
    SELECT round(o.price * (1 - coalesce(r.discount_pct, 0) / 100.0), 2) AS n,
           public.community_price_for(o.product_id, o.id, p_buyer) AS c
    FROM supplier_offers o
    LEFT JOIN buyer_seller_rates r ON r.seller_id = o.supplier_id AND r.buyer_id = p_buyer
         AND (r.valid_until IS NULL OR r.valid_until >= current_date)
    WHERE o.id = p_offer) x;
$$;

REVOKE ALL ON FUNCTION public.propose_community_deal(uuid, uuid, uuid, numeric, int, int, date, text),
       public.review_community_deal(uuid, text, text), public.pledge_community_deal(uuid, int),
       public.community_deals_for(uuid), public.community_price_for(uuid, uuid, uuid),
       public.is_community_member(uuid, uuid), public.my_group_deals() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.offer_price_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.propose_community_deal(uuid, uuid, uuid, numeric, int, int, date, text),
      public.review_community_deal(uuid, text, text), public.pledge_community_deal(uuid, int),
      public.community_deals_for(uuid), public.is_community_member(uuid, uuid), public.my_group_deals() TO authenticated;
GRANT EXECUTE ON FUNCTION public.unit_price_for(uuid, integer, uuid) TO anon, authenticated;
