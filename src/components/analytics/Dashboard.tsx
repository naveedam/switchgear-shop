import React, { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n) || 0);
/** ₹ in lakh / crore for axes and tiles. */
export const inrShort = (n: number) => {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(v >= 1e8 ? 0 : 1)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(v >= 1e6 ? 0 : 1)} L`;
  if (Math.abs(v) >= 1e3) return `₹${(v / 1e3).toFixed(0)}k`;
  return `₹${v.toFixed(0)}`;
};

export const PeriodSelect: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => (
  <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
    <SelectTrigger className="w-44" aria-label="Period"><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="3">Last 3 months</SelectItem>
      <SelectItem value="6">Last 6 months</SelectItem>
      <SelectItem value="12">Last 12 months</SelectItem>
      <SelectItem value="24">Last 24 months</SelectItem>
    </SelectContent>
  </Select>
);

export const Kpis: React.FC<{ items: { label: string; value: string; note?: string }[] }> = ({ items }) => (
  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
    {items.map((k) => (
      <Card key={k.label}>
        <CardContent className="p-4">
          <p className="text-sm text-muted-foreground">{k.label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{k.value}</p>
          {k.note && <p className="mt-0.5 text-xs text-muted-foreground">{k.note}</p>}
        </CardContent>
      </Card>
    ))}
  </div>
);

/** One measure per month as columns, with hover tooltip and a table view. */
export const MonthChart: React.FC<{ title: string; data: Record<string, unknown>[]; dataKey: string; money?: boolean }> = ({ title, data, dataKey, money = true }) => {
  const [table, setTable] = useState(false);
  const fmt = (v: number) => (money ? inrShort(v) : String(v));
  const empty = !data.some((d) => Number(d[dataKey]) > 0);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</Button>
      </CardHeader>
      <CardContent>
        {empty ? <p className="py-10 text-center text-sm text-muted-foreground">Nothing in this period yet.</p> : table ? (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-normal">Month</th><th className="py-1 text-right font-normal">{title}</th></tr></thead>
            <tbody>{data.map((d) => <tr key={String(d.month)} className="border-t"><td className="py-1">{String(d.month)}</td><td className="py-1 text-right tabular-nums">{money ? inr(Number(d[dataKey])) : String(d[dataKey])}</td></tr>)}</tbody>
          </table>
        ) : (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} stroke="hsl(var(--muted-foreground))" />
                <YAxis tickFormatter={fmt} tickLine={false} axisLine={false} width={56} fontSize={12} stroke="hsl(var(--muted-foreground))" />
                <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} formatter={(v: number) => [money ? inr(v) : v, title]}
                  contentStyle={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey={dataKey} fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

/** Ranked list with an inline bar showing each row's share of the top value. */
export const RankList: React.FC<{ title: string; rows: Record<string, unknown>[]; valueKey: string; extra?: (r: Record<string, unknown>) => string; money?: boolean; empty?: string }> = ({
  title, rows, valueKey, extra, money = true, empty = 'Nothing in this period yet.',
}) => {
  const max = Math.max(1, ...rows.map((r) => Number(r[valueKey]) || 0));
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        {!rows.length ? <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p> : (
          <ul className="space-y-2.5">
            {rows.map((r, i) => (
              <li key={i} className="space-y-1 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate">{String(r.name)}</span>
                  <span className="shrink-0 tabular-nums">{money ? inr(Number(r[valueKey])) : String(r[valueKey])}{extra ? <span className="ml-2 text-xs text-muted-foreground">{extra(r)}</span> : null}</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted" aria-hidden><div className="h-1.5 rounded-full bg-primary" style={{ width: `${(Number(r[valueKey]) / max) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};
