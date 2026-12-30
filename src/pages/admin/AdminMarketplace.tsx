import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { db } from '@/hooks/useWorkspace';
import { Kpis, MonthChart, PeriodSelect, RankList, inr, inrShort } from '@/components/analytics/Dashboard';

const QUEUES: [string, string, string][] = [
  ['product_submissions', 'New products to review', '/admin/product-submissions'],
  ['pending_pos', 'Purchase orders waiting for approval', ''],
  ['open_returns', 'Open returns', ''],
  ['open_service', 'Open service requests', ''],
  ['deals_to_review', 'Group deals waiting for a community', ''],
  ['open_rfqs', 'Open RFQs', '/admin/rfqs'],
];

const AdminMarketplace: React.FC = () => {
  const [months, setMonths] = useState(12);
  const q = useQuery({ queryKey: ['platform-analytics', months], queryFn: async () => {
    const { data, error } = await db.rpc('platform_analytics', { p_months: months }); if (error) throw error; return data;
  } });
  const d = q.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Marketplace overview</h1>
          <p className="text-muted-foreground">Order value across all trades, who is buying and selling, and what is waiting on someone.</p></div>
        <PeriodSelect value={months} onChange={setMonths} />
      </div>
      {q.isLoading && <p className="text-muted-foreground">Loading…</p>}
      {q.error && <p className="text-destructive">{(q.error as Error).message}</p>}
      {d && (<>
        <Kpis items={[
          { label: 'Order value (GMV)', value: inrShort(d.totals.gmv), note: inr(d.totals.gmv) },
          { label: 'Supplier orders', value: String(d.totals.seller_orders) },
          { label: 'Buying accounts', value: String(d.totals.buyers) },
          { label: 'Selling accounts', value: String(d.totals.sellers) },
        ]} />
        <div className="grid gap-4 lg:grid-cols-2">
          <MonthChart title="Order value by month" data={d.by_month} dataKey="gmv" />
          <MonthChart title="New companies by month" data={d.by_month} dataKey="new_companies" money={false} />
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <RankList title="By trade" rows={d.by_trade} valueKey="gmv" />
          <RankList title="Top suppliers" rows={d.top_sellers} valueKey="gmv" extra={(r) => `${r.orders} orders`} />
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Waiting on someone</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {QUEUES.map(([k, label, href]) => (
                  <li key={k} className="flex items-center justify-between py-2">
                    {href ? <Link to={href} className="text-primary hover:underline">{label}</Link> : <span>{label}</span>}
                    <span className="tabular-nums font-medium">{d.queues[k]}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </>)}
    </div>
  );
};

export default AdminMarketplace;
