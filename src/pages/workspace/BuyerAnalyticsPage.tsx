import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { db } from '@/hooks/useWorkspace';
import { usePageMeta } from '@/hooks/usePageMeta';
import { ReorderCard } from '@/components/ai/AiAssist';
import { Kpis, MonthChart, PeriodSelect, RankList, inr, inrShort } from '@/components/analytics/Dashboard';

const BuyerAnalyticsPage: React.FC = () => {
  usePageMeta({ title: 'Spend analytics', noindex: true });
  const [months, setMonths] = useState(12);
  const q = useQuery({ queryKey: ['buyer-analytics', months], queryFn: async () => {
    const { data, error } = await db.rpc('buyer_analytics', { p_months: months }); if (error) throw error; return data;
  } });
  const d = q.data;
  return (
    <div className="container mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Spend analytics</h1>
          <p className="text-muted-foreground">What your team has bought, from whom, and for which sites. Cancelled orders are left out.</p></div>
        <PeriodSelect value={months} onChange={setMonths} />
      </div>
      <ReorderCard />
      {q.isLoading && <p className="text-muted-foreground">Loading…</p>}
      {q.error && <p className="text-destructive">{(q.error as Error).message}</p>}
      {d && (<>
        <Kpis items={[
          { label: 'Total spend', value: inrShort(d.totals.spend), note: inr(d.totals.spend) },
          { label: 'Orders', value: String(d.totals.orders) },
          { label: 'Suppliers used', value: String(d.totals.suppliers) },
          { label: 'Average order', value: inrShort(d.totals.avg_order) },
        ]} />
        <MonthChart title="Spend by month" data={d.by_month} dataKey="spend" />
        <div className="grid gap-4 md:grid-cols-2">
          <RankList title="By supplier" rows={d.by_supplier} valueKey="spend" extra={(r) => `${r.orders} orders`} />
          <RankList title="By trade" rows={d.by_trade} valueKey="spend" />
          <RankList title="By site" rows={d.by_site} valueKey="spend" empty="Raise purchase orders against a site to see this." />
          <RankList title="Top products" rows={d.top_products} valueKey="spend" extra={(r) => `${r.qty} units`} />
        </div>
      </>)}
    </div>
  );
};

export default BuyerAnalyticsPage;
