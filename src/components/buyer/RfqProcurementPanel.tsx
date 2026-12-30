/* eslint-disable @typescript-eslint/no-explicit-any -- RPCs not in generated types yet */
import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BadgeCheck, CalendarClock, Download, MessageSquareReply, Search, Trophy, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';
import { cn } from '@/lib/utils';
import { QuoteSummary } from '@/components/ai/AiAssist';

export interface PanelSelection { quoteItemId: string; quoteId: string; sellerId: string; rfqItemId: string; price: number }

interface Line {
  rfq_item_id: string; line_number: number | null; description: string; quantity: number; unit: string | null;
  quote_id: string; quote_item_id: string; seller_id: string; seller_name: string; revision_no: number;
  offered_desc: string | null; quoted_quantity: number; unit_price: number; line_value: number; tax_amount: number;
  freight_share: number; landed_total: number; landed_unit: number; lead_time_days: number | null; warranty_months: number | null;
  payment_terms: string | null; compatibility: string | null; available: boolean; short_quantity: boolean;
  spec_issues: { spec: string; unit: string | null; required: string | null; offered: string | null }[];
  quote_expired: boolean; item_status: string | null;
}
interface Total {
  quote_id: string; seller_id: string; seller_name: string; quote_number: string | null; revision_no: number; lines_quoted: number;
  goods_total: number; tax_total: number; freight: number; landed_total: number; payment_terms: string | null;
  delivery_terms: string | null; max_lead_days: number | null; expires_at: string | null; status: string; revision_requested: boolean;
}
interface Supplier { id: string; name: string; city: string | null; gst_verified: boolean; rating: number | null; reviews: number; categories: string[]; already_invited: boolean }

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n) || 0);
const COMPAT: Record<string, string> = { exact: 'Exact', direct_replacement: 'Direct replacement', new_generation: 'Newer model', refurbished: 'Refurbished', alternative: 'Alternative' };

const RfqProcurementPanel: React.FC<{
  rfqId: string; rfqNumber: string; expiresAt: string | null; closed: boolean;
  isSelected: (quoteItemId: string) => boolean; onToggle: (s: PanelSelection) => void;
}> = ({ rfqId, rfqNumber, expiresAt, closed, isSelected, onToggle }) => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [deadline, setDeadline] = useState(expiresAt ? expiresAt.slice(0, 16) : '');
  const [revFor, setRevFor] = useState<Total | null>(null);
  const [revNote, setRevNote] = useState('');

  const lines = useQuery({
    queryKey: ['compare', rfqId],
    queryFn: async (): Promise<Line[]> => {
      const { data, error } = await db.rpc('compare_quotes', { p_rfq: rfqId });
      if (error) throw error;
      return (data ?? []).map((l: any) => ({ ...l, spec_issues: l.spec_issues ?? [] }));
    },
  });
  const totals = useQuery({
    queryKey: ['compare-totals', rfqId],
    queryFn: async (): Promise<Total[]> => {
      const { data, error } = await db.rpc('compare_quote_totals', { p_rfq: rfqId });
      if (error) throw error;
      return data ?? [];
    },
  });
  const invited = useQuery({
    queryKey: ['rfq-invited', rfqId],
    queryFn: async (): Promise<{ seller_id: string; status: string; name: string }[]> => {
      const { data, error } = await db.from('rfq_seller_invitations').select('seller_id, status').eq('rfq_id', rfqId);
      if (error) throw error;
      const ids = (data ?? []).map((d: any) => d.seller_id);
      const { data: names } = ids.length ? await db.from('organisations').select('id, name').in('id', ids) : { data: [] };
      const byId = new Map((names ?? []).map((n: any) => [n.id, n.name]));
      return (data ?? []).map((d: any) => ({ ...d, name: byId.get(d.seller_id) ?? 'Supplier' }));
    },
  });
  const suppliers = useQuery({
    enabled: inviteOpen,
    queryKey: ['search-suppliers', rfqId, q],
    queryFn: async (): Promise<Supplier[]> => {
      const { data, error } = await db.rpc('search_suppliers', { p_query: q.trim() || null, p_rfq: rfqId });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Group lines by RFQ item; best = lowest landed unit cost among available, full-quantity, spec-clean offers.
  const groups = useMemo(() => {
    const m = new Map<string, Line[]>();
    (lines.data ?? []).forEach((l) => m.set(l.rfq_item_id, [...(m.get(l.rfq_item_id) ?? []), l]));
    return Array.from(m.values()).map((offers) => {
      const clean = offers.filter((o) => o.available && !o.short_quantity && o.spec_issues.length === 0 && !o.quote_expired);
      const best = clean.sort((a, b) => a.landed_unit - b.landed_unit)[0];
      const cheapest = [...offers].filter((o) => o.available).sort((a, b) => a.landed_unit - b.landed_unit)[0];
      return { item: offers[0], offers: [...offers].sort((a, b) => a.landed_unit - b.landed_unit), best, cheapestIsRisky: !!cheapest && cheapest !== best };
    });
  }, [lines.data]);

  const refresh = () => ['compare', 'compare-totals', 'rfq-invited', 'search-suppliers'].forEach((k) => qc.invalidateQueries({ queryKey: [k, rfqId] }));

  const saveDeadline = async () => {
    const { error } = await db.rpc('set_rfq_deadline', { p_rfq: rfqId, p_deadline: deadline ? new Date(deadline).toISOString() : null });
    if (error) return toast({ title: 'Deadline not saved', description: error.message, variant: 'destructive' });
    toast({ title: deadline ? 'Deadline set' : 'Deadline removed' });
  };
  const invite = async () => {
    const { data, error } = await db.rpc('invite_suppliers', { p_rfq: rfqId, p_sellers: picked });
    if (error) return toast({ title: 'Not invited', description: error.message, variant: 'destructive' });
    toast({ title: `${data} supplier${data === 1 ? '' : 's'} invited` });
    setPicked([]); setInviteOpen(false); refresh();
  };
  const requestRevision = async () => {
    if (!revFor) return;
    const { error } = await db.rpc('request_quote_revision', { p_quote: revFor.quote_id, p_note: revNote });
    if (error) return toast({ title: 'Not sent', description: error.message, variant: 'destructive' });
    toast({ title: `Revision requested from ${revFor.seller_name}` });
    setRevFor(null); setRevNote(''); refresh();
  };
  const pickBest = () => groups.forEach((g) => {
    if (g.best && !isSelected(g.best.quote_item_id)) {
      onToggle({ quoteItemId: g.best.quote_item_id, quoteId: g.best.quote_id, sellerId: g.best.seller_id, rfqItemId: g.best.rfq_item_id, price: Number(g.best.landed_total) });
    }
  });

  const exportXlsx = async () => {
    const XLSX = await import('xlsx');
    const rows = (lines.data ?? []).map((l) => ({
      Line: l.line_number ?? '', Item: l.description, 'Qty required': Number(l.quantity), Unit: l.unit ?? '', Supplier: l.seller_name,
      Offered: l.offered_desc ?? '', Match: COMPAT[l.compatibility ?? ''] ?? '', 'Qty quoted': Number(l.quoted_quantity),
      'Unit price': Number(l.unit_price), 'Before GST': Number(l.line_value), GST: Number(l.tax_amount), 'Freight share': Number(l.freight_share),
      'Landed total': Number(l.landed_total), 'Landed per unit': Number(l.landed_unit), 'Lead time (days)': l.lead_time_days ?? '',
      'Warranty (months)': l.warranty_months ?? '', 'Payment terms': l.payment_terms ?? '',
      'Spec differences': l.spec_issues.map((s) => `${s.spec}: needs ${s.required ?? '—'}, offered ${s.offered ?? 'not stated'}`).join('; '),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Comparison');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((totals.data ?? []).map((t) => ({
      Supplier: t.seller_name, Quote: t.quote_number ?? '', Revision: t.revision_no, 'Lines quoted': Number(t.lines_quoted),
      'Before GST': Number(t.goods_total), GST: Number(t.tax_total), Freight: Number(t.freight), 'Landed total': Number(t.landed_total),
      'Payment terms': t.payment_terms ?? '', 'Delivery terms': t.delivery_terms ?? '', 'Longest lead (days)': t.max_lead_days ?? '',
    }))), 'Suppliers');
    XLSX.writeFile(wb, `${rfqNumber}-comparison.xlsx`);
  };

  const pastDeadline = !!expiresAt && new Date(expiresAt) < new Date();

  return (
    <div className="mb-8 space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><CalendarClock className="h-4 w-4" />Quote deadline</CardTitle>
            <CardDescription>{pastDeadline ? 'Closed for new quotes and changes.' : expiresAt ? 'Suppliers can quote and revise until then.' : 'No deadline. Suppliers can quote any time.'}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-2">
            <div><Label htmlFor="rfq-deadline" className="sr-only">Deadline</Label>
              <Input id="rfq-deadline" type="datetime-local" value={deadline} disabled={closed} onChange={(e) => setDeadline(e.target.value)} className="w-56" /></div>
            <Button variant="outline" disabled={closed} onClick={saveDeadline}>Save</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between gap-2 text-base">
              <span className="flex items-center gap-2"><UserPlus className="h-4 w-4" />Invited suppliers ({invited.data?.length ?? 0})</span>
              <Button size="sm" variant="outline" disabled={closed} onClick={() => setInviteOpen(true)}>Invite more</Button>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-1.5">
              {(invited.data ?? []).map((i) => (
                <Badge key={i.seller_id} variant={i.status === 'responded' ? 'default' : 'secondary'}>{i.name}{i.status === 'responded' ? ' ✓' : ''}</Badge>
              ))}
              {invited.data?.length === 0 && <p className="text-sm text-muted-foreground">No suppliers invited yet.</p>}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base">Landed-cost comparison</CardTitle>
            <CardDescription>Price + GST + freight per unit. Offers whose specs don’t meet the line, or that are short on quantity, are flagged and never marked best.</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportXlsx} disabled={!lines.data?.length}><Download className="mr-1 h-4 w-4" />Excel</Button>
            <Button size="sm" onClick={pickBest} disabled={closed || !groups.some((g) => g.best)}><Trophy className="mr-1 h-4 w-4" />Select best per line</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {(totals.data?.length ?? 0) > 0 && <QuoteSummary rfqId={rfqId} quotes={totals.data!.length} />}
          {(totals.data?.length ?? 0) > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {totals.data!.map((t, i) => (
                <div key={t.quote_id} className={cn('rounded-lg border p-3 text-sm', i === 0 && 'border-primary/50')}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{t.seller_name}</p>
                      <p className="text-xs text-muted-foreground">{t.quote_number}{t.revision_no > 1 ? ` · revision ${t.revision_no}` : ''} · {Number(t.lines_quoted)} lines</p>
                    </div>
                    <p className="text-right font-semibold tabular-nums">{inr(t.landed_total)}</p>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {inr(t.goods_total)} + GST {inr(t.tax_total)} + freight {inr(t.freight)}
                    {t.payment_terms ? ` · ${t.payment_terms}` : ''}{t.max_lead_days != null ? ` · up to ${t.max_lead_days} days` : ''}
                  </p>
                  {!closed && (
                    t.revision_requested
                      ? <p className="mt-2 text-xs text-muted-foreground">Revision requested</p>
                      : <Button size="sm" variant="ghost" className="mt-1 h-7 px-2" onClick={() => setRevFor(t)}><MessageSquareReply className="mr-1 h-3.5 w-3.5" />Ask to revise</Button>
                  )}
                </div>
              ))}
            </div>
          )}

          {lines.isLoading && <p className="text-sm text-muted-foreground">Loading quotes…</p>}
          {lines.error && <p className="text-sm text-destructive">{(lines.error as Error).message}</p>}
          {!lines.isLoading && groups.length === 0 && <p className="text-sm text-muted-foreground">No quotes yet.</p>}

          {groups.map(({ item, offers, best, cheapestIsRisky }) => (
            <section key={item.rfq_item_id} className="rounded-lg border">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b bg-muted/40 px-3 py-2">
                <h4 className="text-sm font-medium">{item.line_number ? `${item.line_number}. ` : ''}{item.description}</h4>
                <span className="text-xs text-muted-foreground">Need {Number(item.quantity)} {item.unit ?? ''}</span>
              </header>
              <ul className="divide-y">
                {offers.map((o) => {
                  const sel = isSelected(o.quote_item_id);
                  const risky = o.spec_issues.length > 0 || o.short_quantity || !o.available || o.quote_expired;
                  return (
                    <li key={o.quote_item_id} className={cn('flex flex-col gap-2 px-3 py-2 text-sm sm:flex-row sm:items-center', sel && 'bg-primary/5')}>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{o.seller_name}</span>
                          {best?.quote_item_id === o.quote_item_id && <Badge className="gap-1"><BadgeCheck className="h-3 w-3" />Best</Badge>}
                          {o.compatibility && o.compatibility !== 'exact' && <Badge variant="outline">{COMPAT[o.compatibility] ?? o.compatibility}</Badge>}
                          {o.item_status === 'accepted' && <Badge variant="secondary">Ordered</Badge>}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {o.offered_desc ?? 'As specified'} · {Number(o.quoted_quantity)} × {inr(o.unit_price)}
                          {o.lead_time_days != null ? ` · ${o.lead_time_days} days` : ''}{o.warranty_months ? ` · ${o.warranty_months} mo warranty` : ''}
                        </p>
                        {risky && (
                          <ul className="mt-1 space-y-0.5 text-xs text-destructive">
                            {o.spec_issues.map((s) => (
                              <li key={s.spec} className="flex items-center gap-1"><AlertTriangle className="h-3 w-3 shrink-0" />
                                {s.spec}: needs {s.required ?? '—'}{s.unit ? ` ${s.unit}` : ''}, offered {s.offered ?? 'not stated'}</li>
                            ))}
                            {o.short_quantity && <li className="flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Quoted {Number(o.quoted_quantity)} of {Number(item.quantity)}</li>}
                            {!o.available && <li className="flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Supplier marked unavailable</li>}
                            {o.quote_expired && <li className="flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Quote has expired</li>}
                          </ul>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-3 sm:justify-end">
                        <div className="text-right tabular-nums" title={`${inr(o.line_value)} + GST ${inr(o.tax_amount)} + freight ${inr(o.freight_share)}`}>
                          <div className="font-semibold">{inr(o.landed_unit)}<span className="text-xs font-normal text-muted-foreground"> /unit</span></div>
                          <div className="text-xs text-muted-foreground">{inr(o.landed_total)} landed</div>
                        </div>
                        <Button size="sm" variant={sel ? 'default' : 'outline'} disabled={closed || o.item_status === 'accepted' || !o.available || o.quote_expired}
                          onClick={() => onToggle({ quoteItemId: o.quote_item_id, quoteId: o.quote_id, sellerId: o.seller_id, rfqItemId: o.rfq_item_id, price: Number(o.landed_total) })}
                          aria-pressed={sel}>
                          {sel ? 'Selected' : 'Select'}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {cheapestIsRisky && (
                <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                  The cheapest offer on this line doesn’t meet the requirement, so it isn’t marked best.
                </p>
              )}
            </section>
          ))}
        </CardContent>
      </Card>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Invite suppliers</DialogTitle></DialogHeader>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search suppliers" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search suppliers" />
          </div>
          <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
            {suppliers.isLoading && <li className="px-3 py-2 text-sm text-muted-foreground">Loading…</li>}
            {(suppliers.data ?? []).map((s) => (
              <li key={s.id}>
                <label className={cn('flex cursor-pointer items-start gap-3 px-3 py-2 text-sm', s.already_invited && 'cursor-default opacity-60')}>
                  <input type="checkbox" className="mt-1" disabled={s.already_invited} checked={s.already_invited || picked.includes(s.id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 font-medium">{s.name}{s.gst_verified && <BadgeCheck className="h-3.5 w-3.5 text-verified" aria-label="GST verified" />}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[s.city, s.rating ? `★ ${s.rating} (${s.reviews})` : null, s.categories.slice(0, 3).map((c) => c.replace(/_/g, ' ')).join(', ')].filter(Boolean).join(' · ')}
                      {s.already_invited ? ' · already invited' : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <DialogFooter><Button variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button onClick={invite} disabled={picked.length === 0}>Invite {picked.length || ''}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!revFor} onOpenChange={(o) => !o && setRevFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Ask {revFor?.seller_name} to revise</DialogTitle></DialogHeader>
          <Label htmlFor="rev-note">What should they change?</Label>
          <Textarea id="rev-note" rows={3} value={revNote} onChange={(e) => setRevNote(e.target.value)} placeholder="e.g. Please quote Schneider for line 3 and include freight to Whitefield." />
          <DialogFooter><Button variant="outline" onClick={() => setRevFor(null)}>Cancel</Button><Button onClick={requestRevision} disabled={!revNote.trim()}>Send request</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default RfqProcurementPanel;
