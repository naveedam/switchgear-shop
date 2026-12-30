import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { db } from '@/hooks/useWorkspace';
import { Kpis, MonthChart, PeriodSelect, RankList, inr, inrShort } from '@/components/analytics/Dashboard';

const SellerAnalytics: React.FC = () => {
  const [months, setMonths] = useState(12);
  const q = useQuery({ queryKey: ['seller-analytics', months], queryFn: async () => {
    const { data, error } = await db.rpc('seller_analytics', { p_months: months }); if (error) throw error; return data;
  } });
  const d = q.data;
  const winRate = d && d.quotes.sent ? Math.round((d.quotes.won / d.quotes.sent) * 100) : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Analytics</h1>
          <p className="text-muted-foreground">Your sales, buyers, quotes and stock. Cancelled and rejected orders are left out.</p></div>
        <PeriodSelect value={months} onChange={setMonths} />
      </div>
      {q.isLoading && <p className="text-muted-foreground">Loading…</p>}
      {q.error && <p className="text-destructive">{(q.error as Error).message}</p>}
      {d && (<>
        <Kpis items={[
          { label: 'Sales', value: inrShort(d.totals.revenue), note: inr(d.totals.revenue) },
          { label: 'Orders', value: String(d.totals.orders), note: `${d.totals.delivered} delivered` },
          { label: 'Buyers', value: String(d.totals.buyers), note: `${d.totals.repeat_buyers} came back` },
          { label: 'Quote win rate', value: winRate === null ? '—' : `${winRate}%`, note: `${d.quotes.won} of ${d.quotes.sent} quotes` },
        ]} />
        <MonthChart title="Sales by month" data={d.by_month} dataKey="revenue" />
        <div className="grid gap-4 md:grid-cols-2">
          <RankList title="Top products" rows={d.top_products} valueKey="revenue" extra={(r) => `${r.qty} units`} />
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Stock cover</CardTitle></CardHeader>
            <CardContent>
              {!d.stock_cover.length ? <p className="py-6 text-center text-sm text-muted-foreground">No sales in the last 90 days to measure against.</p> : (
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-normal">Product</th><th className="py-1 text-right font-normal">In stock</th><th className="py-1 text-right font-normal">Sold, 90 days</th><th className="py-1 text-right font-normal">Lasts</th></tr></thead>
                  <tbody>{d.stock_cover.map((r: { name: string; stock: number; sold_90d: number; days_cover: number | null }) => (
                    <tr key={r.name} className="border-t">
                      <td className="py-1.5">{r.name}</td><td className="py-1.5 text-right tabular-nums">{r.stock}</td><td className="py-1.5 text-right tabular-nums">{r.sold_90d}</td>
                      <td className={`py-1.5 text-right tabular-nums ${r.days_cover != null && r.days_cover < 15 ? 'font-medium text-destructive' : ''}`}>{r.days_cover == null ? '—' : `${r.days_cover} days`}</td>
                    </tr>))}</tbody>
                </table>
              )}
              <p className="mt-3 text-xs text-muted-foreground">Returns in this period: {d.returns.count} ({inr(d.returns.value)}).</p>
            </CardContent>
          </Card>
        </div>
      </>)}
    </div>
  );
};

export default SellerAnalytics;
