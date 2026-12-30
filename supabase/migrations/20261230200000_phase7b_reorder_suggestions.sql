-- ============================================================================
-- Phase 7b — Reorder suggestions  (ADDITIVE, read-only)
--   For products the buyer's team has ordered on 2+ separate occasions, work out
--   the usual gap between orders and the usual quantity, and list the ones that
--   are due (or overdue) in the next two weeks.
--   The AI parts of 7b (BOQ matching, quote summary) are in the ai-assist edge function.
-- Undo: supabase/rollback/phase7b_undo.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.reorder_suggestions(p_days_ahead int DEFAULT 14)
RETURNS TABLE (product_id uuid, name text, image text, price numeric, times_ordered bigint, usual_qty int,
               usual_gap_days int, last_ordered date, due_on date, overdue_days int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH buys AS (            -- one row per product per order
    SELECT oi.product_id, o.id AS order_id, o.created_at::date AS d, sum(oi.quantity) AS qty
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN seller_orders s ON s.id = oi.seller_order_id
    WHERE o.buyer_id IN (SELECT public.analytics_buyer_scope())
      AND coalesce(o.status,'') <> 'cancelled' AND coalesce(s.status,'') NOT IN ('cancelled','rejected')
      AND o.created_at >= now() - interval '18 months'
    GROUP BY 1, 2, 3
  ), gaps AS (
    SELECT product_id, d, qty, d - lag(d) OVER (PARTITION BY product_id ORDER BY d) AS gap FROM buys
  ), stats AS (
    SELECT product_id, count(*) AS n, max(d) AS last_d,
           round(percentile_cont(0.5) WITHIN GROUP (ORDER BY qty))::int AS usual_qty,
           round(percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FILTER (WHERE gap >= 3))::int AS usual_gap
    FROM gaps GROUP BY 1
  )
  SELECT st.product_id, p.name, p."Images", p.price, st.n, greatest(st.usual_qty, 1), st.usual_gap, st.last_d,
         st.last_d + st.usual_gap, greatest(current_date - (st.last_d + st.usual_gap), 0)
  FROM stats st JOIN products p ON p.id = st.product_id AND coalesce(p.status,'active') = 'active' AND p.price > 0
  WHERE st.n >= 2 AND st.usual_gap IS NOT NULL
    AND st.last_d + st.usual_gap <= current_date + least(greatest(coalesce(p_days_ahead,14),0),60)
    AND st.last_d + st.usual_gap >= current_date - least(st.usual_gap, 60)   -- skip things clearly no longer bought
  ORDER BY st.last_d + st.usual_gap
  LIMIT 12;
$$;

REVOKE ALL ON FUNCTION public.reorder_suggestions(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_suggestions(int) TO authenticated;
