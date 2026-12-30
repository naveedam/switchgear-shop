-- Undo Phase 6a: restores normal pricing, removes group deals.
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
  SELECT round(b.price * (1 - coalesce(r.discount_pct, 0) / 100.0), 2)
  FROM base b
  LEFT JOIN public.buyer_seller_rates r
    ON r.seller_id = b.vendor_id AND r.buyer_id = p_buyer_id
   AND (r.valid_until IS NULL OR r.valid_until >= current_date);
$$;
CREATE OR REPLACE FUNCTION public.offer_price_for(p_offer uuid, p_buyer uuid DEFAULT auth.uid())
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT round(o.price * (1 - coalesce(r.discount_pct, 0) / 100.0), 2)
  FROM supplier_offers o
  LEFT JOIN buyer_seller_rates r ON r.seller_id = o.supplier_id AND r.buyer_id = p_buyer
       AND (r.valid_until IS NULL OR r.valid_until >= current_date)
  WHERE o.id = p_offer;
$$;

DROP FUNCTION IF EXISTS public.my_group_deals();
DROP FUNCTION IF EXISTS public.community_price_for(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.community_deals_for(uuid);
DROP FUNCTION IF EXISTS public.pledge_community_deal(uuid, int);
DROP FUNCTION IF EXISTS public.review_community_deal(uuid, text, text);
DROP FUNCTION IF EXISTS public.propose_community_deal(uuid, uuid, uuid, numeric, int, int, date, text);
DROP FUNCTION IF EXISTS public.is_community_member(uuid, uuid);
DROP TABLE IF EXISTS public.community_pledges;
DROP TABLE IF EXISTS public.community_deals;
REVOKE ALL ON FUNCTION public.offer_price_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
