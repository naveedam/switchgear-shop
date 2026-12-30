import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShoppingCart, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useCart } from '@/contexts/CartContext';
import { db } from '@/hooks/useWorkspace';

interface Deal {
  deal_id: string; product_id: string; offer_id: string | null; product_name: string; image: string | null; supplier_name: string;
  deal_price: number; list_price: number; target_qty: number; pledged: number; my_pledge: number | null;
  max_per_member: number | null; ends_at: string; status: 'live' | 'unlocked'; supplier_note: string | null;
}
const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n));
const lastDay = (iso: string) => { const d = new Date(iso); d.setDate(d.getDate() - 1); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); };

/** Group deals a member sees on their community page. */
export const CommunityGroupDeals: React.FC<{ communityId: string }> = ({ communityId }) => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { addToCart } = useCart();
  const [qty, setQty] = useState<Record<string, string>>({});
  const deals = useQuery({
    queryKey: ['group-deals', communityId],
    queryFn: async (): Promise<Deal[]> => {
      const { data, error } = await db.rpc('community_deals_for', { p_community: communityId });
      if (error) throw error;
      return data ?? [];
    },
  });
  if (!deals.data?.length) return null;

  const pledge = async (d: Deal) => {
    const n = Number(qty[d.deal_id] ?? d.my_pledge ?? 0);
    if (!Number.isInteger(n) || n < 0) return toast({ title: 'Enter a whole number', variant: 'destructive' });
    const { data, error } = await db.rpc('pledge_community_deal', { p_id: d.deal_id, p_qty: n });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: data.status === 'unlocked' && d.status === 'live' ? 'Target reached — the deal price is now unlocked' : n ? `You’re in for ${n}` : 'Pledge removed' });
    qc.invalidateQueries({ queryKey: ['group-deals', communityId] });
  };

  return (
    <section aria-labelledby="gd-h" className="space-y-3">
      <h2 id="gd-h" className="flex items-center gap-2 text-xl font-semibold"><Users className="h-5 w-5" aria-hidden />Group deals</h2>
      <p className="text-sm text-muted-foreground">Say how many you’d buy. When neighbours together reach the target, everyone can buy at the group price until the deal ends.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {deals.data.map((d) => {
          const pct = Math.min(100, Math.round((Number(d.pledged) / d.target_qty) * 100));
          return (
            <li key={d.deal_id} className="space-y-3 rounded-xl border p-4">
              <div className="flex gap-3">
                {d.image && <img src={d.image} alt="" className="h-16 w-16 rounded-md border object-cover" />}
                <div className="min-w-0">
                  <p className="font-medium">{d.product_name}</p>
                  <p className="text-sm text-muted-foreground">from {d.supplier_name} · ends {lastDay(d.ends_at)}</p>
                  <p className="mt-1"><span className="text-lg font-semibold">{inr(d.deal_price)}</span> <s className="text-sm text-muted-foreground">{inr(d.list_price)}</s></p>
                </div>
              </div>
              {d.supplier_note && <p className="text-sm text-muted-foreground">{d.supplier_note}</p>}
              <div className="space-y-1">
                <Progress value={pct} aria-label="Group progress" />
                <p className="text-sm">{d.status === 'unlocked' ? <Badge className="bg-verified/15 text-verified hover:bg-verified/15">Unlocked</Badge> : `${d.pledged} of ${d.target_qty} pledged`}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input className="w-20" inputMode="numeric" aria-label="Quantity you’d buy"
                  placeholder="Qty" value={qty[d.deal_id] ?? d.my_pledge?.toString() ?? ''} onChange={(e) => setQty({ ...qty, [d.deal_id]: e.target.value })} />
                <Button size="sm" variant="outline" onClick={() => pledge(d)}>{d.my_pledge ? 'Update pledge' : 'Count me in'}</Button>
                {d.status === 'unlocked' && (
                  <Button size="sm" onClick={() => { addToCart({ productId: d.product_id, name: d.product_name, price: Number(d.deal_price), featuredImage: d.image || '/placeholder.svg', offerId: d.offer_id }); toast({ title: 'Added to cart at the group price' }); }}>
                    <ShoppingCart className="mr-1 h-4 w-4" />Buy now
                  </Button>
                )}
              </div>
              {d.max_per_member && <p className="text-xs text-muted-foreground">Up to {d.max_per_member} per household.</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/** Deals waiting for a community manager's approval. */
export const DealApprovals: React.FC<{ communityIds: string[] }> = ({ communityIds }) => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const q = useQuery({
    enabled: communityIds.length > 0,
    queryKey: ['deal-approvals', communityIds],
    queryFn: async () => {
      const { data, error } = await db.from('community_deals')
        .select('id, deal_price, list_price, target_qty, max_per_member, ends_at, supplier_note, community_id, products(name), companies(name)')
        .in('community_id', communityIds).eq('status', 'proposed').order('created_at');
      if (error) throw error;
      return (data ?? []) as { id: string; deal_price: number; list_price: number; target_qty: number; max_per_member: number | null; ends_at: string; supplier_note: string | null; products: { name: string } | null; companies: { name: string } | null }[];
    },
  });
  if (!q.data?.length) return null;
  const act = async (id: string, action: 'approve' | 'reject') => {
    const { error } = await db.rpc('review_community_deal', { p_id: id, p_action: action, p_note: notes[id]?.trim() || null });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    toast({ title: action === 'approve' ? 'Deal is live for residents' : 'Deal declined' });
    qc.invalidateQueries({ queryKey: ['deal-approvals'] });
  };
  return (
    <section aria-labelledby="da-h" className="space-y-3 rounded-xl border p-4">
      <h2 id="da-h" className="text-lg font-semibold">Group deals to approve</h2>
      {q.data.map((d) => (
        <div key={d.id} className="space-y-2 border-t pt-3 first:border-0 first:pt-0">
          <p className="font-medium">{d.products?.name} — {inr(d.deal_price)} <s className="text-sm font-normal text-muted-foreground">{inr(d.list_price)}</s></p>
          <p className="text-sm text-muted-foreground">From {d.companies?.name} · unlocks at {d.target_qty} units{d.max_per_member ? ` · max ${d.max_per_member} per household` : ''} · ends {lastDay(d.ends_at)}{d.supplier_note ? ` · “${d.supplier_note}”` : ''}</p>
          <Textarea rows={1} placeholder="Note to supplier (needed to decline)" value={notes[d.id] ?? ''} onChange={(e) => setNotes({ ...notes, [d.id]: e.target.value })} aria-label="Note to supplier" />
          <div className="flex gap-2"><Button size="sm" onClick={() => act(d.id, 'approve')}>Approve</Button><Button size="sm" variant="outline" onClick={() => act(d.id, 'reject')}>Decline</Button></div>
        </div>
      ))}
    </section>
  );
};
