import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, ShoppingCart, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useCart } from '@/contexts/CartContext';
import { supabase } from '@/integrations/supabase/client';
import { db } from '@/hooks/useWorkspace';

/** Calls the ai-assist edge function and surfaces its error message (not a generic one). */
async function callAi<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('ai-assist', { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep default */ }
    throw new Error(msg);
  }
  return data as T;
}
const inr = (n: number | null) => (n == null ? '' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n)));

// ------------------------------------------------- BOQ → catalogue matches
interface Suggestion { line_id: string; line: string; product_id: string; product: string; price: number | null; confidence: number; reason: string }

export const BoqMatchButton: React.FC<{ projectId: string; unlinked: number; onLinked: () => void }> = ({ projectId, unlinked, onLinked }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const r = await callAi<{ suggestions: Suggestion[]; note?: string }>({ action: 'boq_matches', project_id: projectId });
      if (!r.suggestions.length) return toast({ title: 'No confident matches', description: r.note ?? 'Link these lines by hand with the search.' });
      setList(r.suggestions);
      setPicked(new Set(r.suggestions.filter((s) => s.confidence >= 0.75).map((s) => s.line_id)));
    } catch (e) {
      toast({ title: 'Couldn’t get suggestions', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const apply = async () => {
    if (!list) return;
    setSaving(true);
    let n = 0;
    for (const s of list.filter((x) => picked.has(x.line_id))) {
      const { error } = await db.from('project_bom_items').update({ product_id: s.product_id, updated_at: new Date().toISOString() }).eq('id', s.line_id);
      if (!error) n++;
    }
    setSaving(false);
    toast({ title: `${n} line${n === 1 ? '' : 's'} linked` });
    setList(null);
    onLinked();
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={run} disabled={busy || unlinked === 0} title={unlinked === 0 ? 'Every line is linked' : undefined}>
        <Sparkles className="mr-1 h-4 w-4" />{busy ? 'Looking…' : 'Suggest matches'}
      </Button>
      <Dialog open={!!list} onOpenChange={(o) => !o && setList(null)}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Suggested catalogue matches</DialogTitle>
            <DialogDescription>Suggested by AI from the catalogue search. Strong matches are ticked; check ratings before linking.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y">
            {list?.map((s) => (
              <li key={s.line_id} className="flex gap-3 py-3 text-sm">
                <Checkbox className="mt-0.5" checked={picked.has(s.line_id)} aria-label={`Link ${s.line}`}
                  onCheckedChange={(c) => { const n = new Set(picked); if (c) n.add(s.line_id); else n.delete(s.line_id); setPicked(n); }} />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-muted-foreground">{s.line}</p>
                  <p className="font-medium">→ {s.product}{s.price ? <span className="font-normal text-muted-foreground"> · {inr(s.price)}</span> : null}</p>
                  <p className={s.confidence >= 0.75 ? 'text-xs text-verified' : 'text-xs text-muted-foreground'}>{Math.round(s.confidence * 100)}% match{s.reason ? ` — ${s.reason}` : ''}</p>
                </div>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setList(null)}>Cancel</Button>
            <Button onClick={apply} disabled={saving || picked.size === 0}>{saving ? 'Linking…' : `Link ${picked.size} line${picked.size === 1 ? '' : 's'}`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

// ------------------------------------------------------- quote summary
export const QuoteSummary: React.FC<{ rfqId: string; quotes: number }> = ({ rfqId, quotes }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    try { setText((await callAi<{ summary: string }>({ action: 'quote_summary', rfq_id: rfqId })).summary); }
    catch (e) { toast({ title: 'Couldn’t summarise', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const lines = (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <div className="space-y-3">
      <Button size="sm" variant="outline" onClick={run} disabled={busy || quotes === 0}>
        {text ? <RefreshCw className="mr-1 h-4 w-4" /> : <Sparkles className="mr-1 h-4 w-4" />}{busy ? 'Reading the quotes…' : text ? 'Summarise again' : 'Summarise quotes'}
      </Button>
      {text && (
        <div className="rounded-lg border bg-muted/40 p-3 text-sm" aria-live="polite">
          <ul className="list-disc space-y-1 pl-5">
            {lines.filter((l) => l.startsWith('-') || l.startsWith('•')).map((l, i) => <li key={i}>{l.replace(/^[-•]\s*/, '').replace(/\*\*/g, '')}</li>)}
          </ul>
          {lines.filter((l) => !l.startsWith('-') && !l.startsWith('•')).map((l, i) => <p key={i} className="mt-2 font-medium">{l.replace(/\*\*/g, '')}</p>)}
          <p className="mt-2 text-xs text-muted-foreground">Written by AI from the comparison table. Check figures before ordering.</p>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------- reorder reminders
interface Reorder { product_id: string; name: string; image: string | null; price: number; times_ordered: number; usual_qty: number; usual_gap_days: number; last_ordered: string; due_on: string; overdue_days: number }

export const ReorderCard: React.FC = () => {
  const { addManyToCart } = useCart();
  const { toast } = useToast();
  const q = useQuery({ queryKey: ['reorder-suggestions'], queryFn: async (): Promise<Reorder[]> => {
    const { data, error } = await db.rpc('reorder_suggestions', { p_days_ahead: 14 }); if (error) throw error; return data ?? [];
  } });
  if (!q.data?.length) return null;
  const when = (r: Reorder) => {
    const days = Math.round((new Date(r.due_on + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
    return days < 0 ? `${-days} days overdue` : days === 0 ? 'due today' : `due in ${days} days`;
  };
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Time to reorder?</CardTitle></CardHeader>
      <CardContent>
        <p className="mb-3 text-sm text-muted-foreground">Based on how often your team usually buys these.</p>
        <ul className="divide-y">
          {q.data.map((r) => (
            <li key={r.product_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{r.name}</p>
                <p className="text-muted-foreground">Usually {r.usual_qty} every {r.usual_gap_days} days · last bought {new Date(r.last_ordered).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · <span className={r.overdue_days > 0 ? 'text-destructive' : ''}>{when(r)}</span></p>
              </div>
              <Button size="sm" variant="outline" onClick={() => { addManyToCart([{ productId: r.product_id, name: r.name, price: Number(r.price), quantity: r.usual_qty, featuredImage: r.image || '/placeholder.svg' }]); toast({ title: `${r.usual_qty} × ${r.name} added to cart` }); }}>
                <ShoppingCart className="mr-1 h-4 w-4" />Add {r.usual_qty}
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};
