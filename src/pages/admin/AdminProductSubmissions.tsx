/* eslint-disable @typescript-eslint/no-explicit-any -- tables not in generated types yet */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';

interface Sub {
  id: string; name: string; brand_name: string | null; model_number: string | null; description: string | null; hsn_code: string | null;
  gst_rate: number | null; specs: Record<string, unknown>; price: number; stock_quantity: number | null; min_order_quantity: number;
  lead_time_days: number | null; dispatch_city: string | null; status: string; review_note: string | null; created_at: string;
  companies: { name: string | null; gstin: string | null } | null;
  catalog_categories: { name: string } | null;
}

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));

const AdminProductSubmissions: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});

  const subs = useQuery({
    queryKey: ['admin-submissions', status],
    queryFn: async (): Promise<Sub[]> => {
      const { data, error } = await db.from('product_submissions')
        .select('*, companies(name, gstin), catalog_categories(name)').eq('status', status).order('created_at');
      if (error) throw error;
      return data ?? [];
    },
  });
  const labels = useQuery({
    queryKey: ['attr-labels'],
    staleTime: Infinity,
    queryFn: async (): Promise<Record<string, string>> => {
      const { data, error } = await db.from('attribute_definitions').select('code, label, unit');
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((a: any) => [a.code, a.unit ? `${a.label} (${a.unit})` : a.label]));
    },
  });

  const batches = useQuery({
    enabled: status === 'pending',
    queryKey: ['admin-batches'],
    queryFn: async (): Promise<{ batch_id: string; supplier: string; category: string; file_name: string | null; created_at: string; pending: number }[]> => {
      const { data, error } = await db.rpc('pending_batches');
      if (error) throw error;
      return data ?? [];
    },
  });
  const [approving, setApproving] = useState('');
  const approveBatch = async (id: string, count: number) => {
    if (!window.confirm(`Approve and publish all ${count} products in this upload? Check a few of them below first.`)) return;
    setApproving(id);
    const { data, error } = await db.rpc('review_batch', { p_batch: id, p_note: null });
    setApproving('');
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    const failed = (data?.failed ?? []) as { name: string; error: string }[];
    toast({
      title: `${data?.approved ?? 0} products published`,
      description: failed.length ? `${failed.length} left waiting: ${failed.slice(0, 3).map((f) => `${f.name} (${f.error})`).join('; ')}` : undefined,
      variant: failed.length ? 'destructive' : undefined,
    });
    qc.invalidateQueries({ queryKey: ['admin-submissions'] });
    qc.invalidateQueries({ queryKey: ['admin-batches'] });
  };

  const review = async (s: Sub, approve: boolean) => {
    const note = notes[s.id]?.trim() || null;
    if (!approve && !note) return toast({ title: 'Add a note so the supplier knows what to fix', variant: 'destructive' });
    const { error } = await db.rpc('review_submission', { p_id: s.id, p_approve: approve, p_note: note });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    toast({ title: approve ? 'Approved and published' : 'Sent back to supplier', description: s.name });
    qc.invalidateQueries({ queryKey: ['admin-submissions'] });
    qc.invalidateQueries({ queryKey: ['admin-batches'] });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">New product requests</h1>
          <p className="text-muted-foreground">Products suppliers want to add to the catalogue. Approving publishes the product with the supplier’s price.</p>
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="pending">Waiting for review</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
            <SelectItem value="rejected">Sent back</SelectItem>
            <SelectItem value="withdrawn">Withdrawn</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {status === 'pending' && !!batches.data?.length && (
        <Card>
          <CardHeader><CardTitle className="text-lg">Bulk uploads waiting</CardTitle></CardHeader>
          <CardContent className="divide-y">
            {batches.data.map((b) => (
              <div key={b.batch_id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="font-medium">{b.supplier} — {b.category}</p>
                  <p className="text-sm text-muted-foreground">{b.file_name ?? 'Upload'} · {new Date(b.created_at).toLocaleDateString('en-IN')} · {b.pending} waiting</p>
                </div>
                <Button size="sm" disabled={approving === b.batch_id} onClick={() => approveBatch(b.batch_id, Number(b.pending))}>
                  {approving === b.batch_id ? 'Publishing…' : `Approve all ${b.pending}`}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {subs.isLoading && <p className="text-muted-foreground">Loading…</p>}
      {subs.data?.length === 0 && <p className="text-muted-foreground">Nothing here.</p>}

      {subs.data?.map((s) => (
        <Card key={s.id}>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-lg">{s.name}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {s.catalog_categories?.name} · from {s.companies?.name ?? 'supplier'}{s.companies?.gstin ? ` (${s.companies.gstin})` : ''} · {new Date(s.created_at).toLocaleDateString('en-IN')}
              </p>
            </div>
            <Badge variant="secondary" className="text-base tabular-nums">{inr(Number(s.price))}</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['Brand', s.brand_name], ['Model', s.model_number], ['HSN', s.hsn_code],
                ['GST', s.gst_rate != null ? `${s.gst_rate}%` : null], ['Stock', s.stock_quantity], ['Min order', s.min_order_quantity],
                ['Dispatch', [s.lead_time_days != null ? `${s.lead_time_days} days` : null, s.dispatch_city].filter(Boolean).join(' from ')],
                ...Object.entries(s.specs ?? {}).map(([k, v]) => [labels.data?.[k] ?? k, show(v)]),
              ].filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => (
                <div key={String(k)} className="flex gap-2"><dt className="text-muted-foreground">{k}:</dt><dd className="font-medium">{String(v)}</dd></div>
              ))}
            </dl>
            {s.description && <p className="text-sm">{s.description}</p>}
            {status === 'pending' ? (
              <div className="space-y-2">
                <Textarea rows={2} placeholder="Note to supplier (required to send back)" value={notes[s.id] ?? ''}
                  onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })} aria-label="Review note" />
                <div className="flex gap-2">
                  <Button onClick={() => review(s, true)}>Approve and publish</Button>
                  <Button variant="outline" onClick={() => review(s, false)}>Send back</Button>
                </div>
              </div>
            ) : s.review_note && <p className="text-sm text-muted-foreground">Note: {s.review_note}</p>}
          </CardContent>
        </Card>
      ))}
    </div>
  );
};

export default AdminProductSubmissions;
