-- ============================================================================
-- Phase 7a — Analytics dashboards + brand service contacts  (ADDITIVE, read-only reports)
--   buyer_analytics()  : spend by month, supplier, trade, site; top products
--   seller_analytics() : sales, buyers, quote win rate, returns, stock cover
--   platform_analytics(): marketplace overview for admins
--   brands.service_*   : where to go for brand warranty service
-- Undo: supabase/rollback/phase7a_undo.sql
-- ============================================================================

-- ------------------------------------------------------- brand service
ALTER TABLE public.brands
  ADD COLUMN IF NOT EXISTS service_phone text,
  ADD COLUMN IF NOT EXISTS service_email text,
  ADD COLUMN IF NOT EXISTS service_url   text CHECK (service_url IS NULL OR service_url ~* '^https://'),
  ADD COLUMN IF NOT EXISTS service_hours text,
  ADD COLUMN IF NOT EXISTS service_note  text;

CREATE OR REPLACE FUNCTION public.brand_service_for(p_product uuid)
RETURNS TABLE (brand_name text, service_phone text, service_email text, service_url text, service_hours text,
               service_note text, model_number text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.name, b.service_phone, b.service_email, b.service_url, b.service_hours, b.service_note, p.model_number
  FROM products p JOIN brands b ON b.id = p.brand_id
  WHERE p.id = p_product;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_brand_service(p_brand uuid, p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Administrators only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF nullif(btrim(p->>'service_url'),'') IS NOT NULL AND btrim(p->>'service_url') !~* '^https://' THEN
    RAISE EXCEPTION 'The service page link must start with https://';
  END IF;
  UPDATE brands SET service_phone = nullif(btrim(p->>'service_phone'),''), service_email = nullif(btrim(p->>'service_email'),''),
         service_url = nullif(btrim(p->>'service_url'),''), service_hours = nullif(btrim(p->>'service_hours'),''),
         service_note = nullif(btrim(p->>'service_note'),''), updated_at = now()
   WHERE id = p_brand;
  IF NOT FOUND THEN RAISE EXCEPTION 'Brand not found'; END IF;
END $$;

-- ------------------------------------------------------- shared helpers
-- Trade (vertical) name for a product: its catalogue category's vertical, or Electrical for legacy shop products.
CREATE OR REPLACE FUNCTION public.product_trade(p_product uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((
    SELECT coalesce(v.name, CASE WHEN p.category IS NOT NULL THEN 'Electrical' END)
    FROM products p
    LEFT JOIN catalog_categories c ON c.id = p.catalog_category_id
    LEFT JOIN verticals v ON v.id = c.vertical_id
    WHERE p.id = p_product), 'Other');
$$;

-- Buyer accounts whose orders the caller may see: themselves, plus members of
-- organisations where the caller holds orders.view.
CREATE OR REPLACE FUNCTION public.analytics_buyer_scope()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid()
  UNION
  SELECT m2.user_id FROM organisation_members m
  JOIN organisation_members m2 ON m2.organisation_id = m.organisation_id AND m2.status = 'active'
  WHERE m.user_id = auth.uid() AND m.status = 'active' AND public.has_permission(m.organisation_id, 'orders.view');
$$;

-- ---------------------------------------------------------- buyer view
CREATE OR REPLACE FUNCTION public.buyer_analytics(p_months int DEFAULT 12)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH so AS (
    SELECT s.id, s.order_id, s.seller_id, s.total_amount, o.created_at
    FROM seller_orders s JOIN orders o ON o.id = s.order_id
    WHERE o.buyer_id IN (SELECT public.analytics_buyer_scope())
      AND coalesce(s.status,'') NOT IN ('cancelled','rejected')
      AND coalesce(o.status,'') <> 'cancelled'
      AND o.created_at >= date_trunc('month', now()) - make_interval(months => greatest(least(p_months,36),1) - 1)
  ), items AS (
    SELECT oi.product_id, oi.quantity, oi.total_price, so.order_id FROM order_items oi JOIN so ON so.id = oi.seller_order_id
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('spend', coalesce(sum(total_amount),0), 'orders', count(DISTINCT order_id),
                                         'suppliers', count(DISTINCT seller_id),
                                         'avg_order', CASE WHEN count(DISTINCT order_id) > 0 THEN round(sum(total_amount) / count(DISTINCT order_id), 2) ELSE 0 END)
               FROM so),
    'by_month', coalesce((SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'Mon YY'), 'spend', coalesce(x.spend,0)) ORDER BY m)
               FROM generate_series(date_trunc('month', now()) - make_interval(months => greatest(least(p_months,36),1) - 1),
                                    date_trunc('month', now()), interval '1 month') m
               LEFT JOIN (SELECT date_trunc('month', created_at) mo, sum(total_amount) spend FROM so GROUP BY 1) x ON x.mo = m), '[]'),
    'by_supplier', coalesce((SELECT jsonb_agg(r) FROM (SELECT c.name, sum(so.total_amount) AS spend, count(*) AS orders
               FROM so JOIN companies c ON c.id = so.seller_id GROUP BY c.name ORDER BY 2 DESC LIMIT 10) r), '[]'),
    'by_trade', coalesce((SELECT jsonb_agg(r) FROM (SELECT public.product_trade(product_id) AS name, sum(total_price) AS spend
               FROM items GROUP BY 1 ORDER BY 2 DESC) r), '[]'),
    'by_site', coalesce((SELECT jsonb_agg(r) FROM (
               SELECT coalesce(st.name, 'Not linked to a site') AS name, sum(so.total_amount) AS spend
               FROM so LEFT JOIN LATERAL (SELECT site_id FROM purchase_orders po WHERE po.order_id = so.order_id LIMIT 1) po ON true
               LEFT JOIN sites st ON st.id = po.site_id GROUP BY 1 ORDER BY 2 DESC LIMIT 10) r), '[]'),
    'top_products', coalesce((SELECT jsonb_agg(r) FROM (SELECT p.name, sum(i.quantity) AS qty, sum(i.total_price) AS spend
               FROM items i JOIN products p ON p.id = i.product_id GROUP BY p.name ORDER BY 3 DESC LIMIT 10) r), '[]')
  );
$$;

-- --------------------------------------------------------- seller view
CREATE OR REPLACE FUNCTION public.seller_analytics(p_months int DEFAULT 12)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH win AS (SELECT date_trunc('month', now()) - make_interval(months => greatest(least(p_months,36),1) - 1) AS since),
  so AS (
    SELECT s.id, s.order_id, s.total_amount, s.status, o.buyer_id, o.created_at
    FROM seller_orders s JOIN orders o ON o.id = s.order_id, win
    WHERE s.seller_id = auth.uid() AND coalesce(s.status,'') NOT IN ('cancelled','rejected') AND o.created_at >= win.since
  ), buyers AS (SELECT buyer_id, count(*) n FROM so GROUP BY 1),
  sold90 AS (
    SELECT oi.product_id, oi.offer_id, sum(oi.quantity) qty FROM order_items oi
    JOIN seller_orders s ON s.id = oi.seller_order_id JOIN orders o ON o.id = s.order_id
    WHERE s.seller_id = auth.uid() AND coalesce(s.status,'') NOT IN ('cancelled','rejected') AND o.created_at >= now() - interval '90 days'
    GROUP BY 1, 2
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('revenue', coalesce(sum(total_amount),0), 'orders', count(*), 'buyers', count(DISTINCT buyer_id),
                       'repeat_buyers', (SELECT count(*) FROM buyers WHERE n > 1),
                       'delivered', count(*) FILTER (WHERE status = 'delivered')) FROM so),
    'by_month', coalesce((SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'Mon YY'), 'revenue', coalesce(x.rev,0), 'orders', coalesce(x.n,0)) ORDER BY m)
               FROM win, generate_series(win.since, date_trunc('month', now()), interval '1 month') m
               LEFT JOIN (SELECT date_trunc('month', created_at) mo, sum(total_amount) rev, count(*) n FROM so GROUP BY 1) x ON x.mo = m), '[]'),
    'top_products', coalesce((SELECT jsonb_agg(r) FROM (SELECT p.name, sum(oi.quantity) AS qty, sum(oi.total_price) AS revenue
               FROM order_items oi JOIN so ON so.id = oi.seller_order_id JOIN products p ON p.id = oi.product_id
               GROUP BY p.name ORDER BY 3 DESC LIMIT 10) r), '[]'),
    'quotes', (SELECT jsonb_build_object('sent', count(*) FILTER (WHERE q.status <> 'draft'),
                       'won', count(*) FILTER (WHERE q.status IN ('accepted','partially_accepted')))
               FROM seller_quotes q, win WHERE q.seller_id = auth.uid() AND q.created_at >= win.since),
    'returns', (SELECT jsonb_build_object('count', count(*), 'value', coalesce(sum(r.amount),0))
                FROM return_requests r, win WHERE r.seller_id = auth.uid() AND r.status NOT IN ('rejected','cancelled') AND r.created_at >= win.since),
    'stock_cover', coalesce((SELECT jsonb_agg(r) FROM (
               SELECT s.name, s.stock_quantity AS stock, coalesce(x.qty,0) AS sold_90d,
                      CASE WHEN coalesce(x.qty,0) > 0 THEN round(s.stock_quantity / (x.qty / 90.0)) END AS days_cover
               FROM public.my_stock() s LEFT JOIN sold90 x ON x.product_id = s.product_id AND x.offer_id IS NOT DISTINCT FROM s.offer_id
               WHERE s.stock_quantity IS NOT NULL AND (coalesce(x.qty,0) > 0 OR s.is_low)
               ORDER BY CASE WHEN coalesce(x.qty,0) > 0 THEN s.stock_quantity / (x.qty / 90.0) END NULLS LAST LIMIT 10) r), '[]')
  );
$$;

-- ------------------------------------------------------- platform view
CREATE OR REPLACE FUNCTION public.platform_analytics(p_months int DEFAULT 12)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_since timestamptz := date_trunc('month', now()) - make_interval(months => greatest(least(p_months,36),1) - 1); v jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Administrators only' USING ERRCODE = 'insufficient_privilege'; END IF;
  WITH so AS (
    SELECT s.id, s.seller_id, s.total_amount, o.buyer_id, o.created_at FROM seller_orders s JOIN orders o ON o.id = s.order_id
    WHERE coalesce(s.status,'') NOT IN ('cancelled','rejected') AND o.created_at >= v_since)
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('gmv', coalesce(sum(total_amount),0), 'seller_orders', count(*),
                       'buyers', count(DISTINCT buyer_id), 'sellers', count(DISTINCT seller_id)) FROM so),
    'by_month', coalesce((SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'Mon YY'), 'gmv', coalesce(x.gmv,0),
                       'buyers', coalesce(x.b,0), 'new_companies', coalesce(n.c,0)) ORDER BY m)
               FROM generate_series(v_since, date_trunc('month', now()), interval '1 month') m
               LEFT JOIN (SELECT date_trunc('month', created_at) mo, sum(total_amount) gmv, count(DISTINCT buyer_id) b FROM so GROUP BY 1) x ON x.mo = m
               LEFT JOIN (SELECT date_trunc('month', created_at) mo, count(*) c FROM companies WHERE created_at >= v_since GROUP BY 1) n ON n.mo = m), '[]'),
    'by_trade', coalesce((SELECT jsonb_agg(r) FROM (SELECT public.product_trade(oi.product_id) AS name, sum(oi.total_price) AS gmv
               FROM order_items oi JOIN so ON so.id = oi.seller_order_id GROUP BY 1 ORDER BY 2 DESC) r), '[]'),
    'top_sellers', coalesce((SELECT jsonb_agg(r) FROM (SELECT c.name, sum(so.total_amount) AS gmv, count(*) AS orders
               FROM so JOIN companies c ON c.id = so.seller_id GROUP BY c.name ORDER BY 2 DESC LIMIT 10) r), '[]'),
    'queues', jsonb_build_object(
       'product_submissions', (SELECT count(*) FROM product_submissions WHERE status = 'pending'),
       'open_returns', (SELECT count(*) FROM return_requests WHERE status IN ('requested','approved','picked_up','received')),
       'open_service', (SELECT count(*) FROM product_service_requests WHERE status IN ('open','scheduled')),
       'pending_pos', (SELECT count(*) FROM purchase_orders WHERE status = 'pending_approval'),
       'deals_to_review', (SELECT count(*) FROM community_deals WHERE status = 'proposed'),
       'open_rfqs', (SELECT count(*) FROM rfqs WHERE created_at >= v_since AND coalesce(status,'') NOT IN ('closed','cancelled','expired','converted')))
  ) INTO v;
  RETURN v;
END $$;

REVOKE ALL ON FUNCTION public.brand_service_for(uuid), public.admin_set_brand_service(uuid, jsonb), public.product_trade(uuid),
       public.analytics_buyer_scope(), public.buyer_analytics(int), public.seller_analytics(int), public.platform_analytics(int)
       FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.brand_service_for(uuid), public.admin_set_brand_service(uuid, jsonb),
      public.buyer_analytics(int), public.seller_analytics(int), public.platform_analytics(int) TO authenticated;
-- Supabase also grants authenticated directly; the two helpers are internal only.
REVOKE EXECUTE ON FUNCTION public.product_trade(uuid), public.analytics_buyer_scope() FROM authenticated;
