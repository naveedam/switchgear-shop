import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';

interface MyDeal { deal_id: string; community_name: string; product_name: string; deal_price: number; list_price: number; target_qty: number; pledged: number; pledgers: number; ends_at: string; status: string; review_note: string | null }
interface Item { product_id: string; offer_id: string | null; name: string; price: number; status: string }

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n));
const STATUS: Record<string, [string, 'default' | 'secondary' | 'destructive' | 'outline']> = {
  proposed: ['Waiting for approval', 'secondary'], live: ['Collecting pledges', 'default'], unlocked: ['Unlocked', 'default'],
  rejected: ['Declined', 'destructive'], cancelled: ['Cancelled', 'outline'], ended: ['Ended', 'outline'],
};
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

const SellerGroupDeals: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ community: '', item: '', price: '', target: '', max: '', ends: inDays(14), note: '' });

  const deals = useQuery({ queryKey: ['my-group-deals'], queryFn: async (): Promise<MyDeal[]> => {
    const { data, error } = await db.rpc('my_group_deals'); if (error) throw error; return data ?? [];
  } });
  const communities = useQuery({ enabled: open, queryKey: ['live-communities'], queryFn: async () => {
    const { data, error } = await db.from('communities').select('id, name, city').eq('status', 'live').order('name');
    if (error) throw error; return (data ?? []) as { id: string; name: string; city: string | null }[];
  } });
  const items = useQuery({ enabled: open, queryKey: ['my-stock'], queryFn: async (): Promise<Item[]> => {
    const { data, error } = await db.rpc('my_stock'); if (error) throw error; return data ?? [];
  } });
  const sellable = (items.data ?? []).filter((i) => i.status === 'active' && Number(i.price) > 0);
  const key = (i: Item) => `${i.product_id}|${i.offer_id ?? ''}`;
  const chosen = sellable.find((i) => key(i) === f.item);

  const save = async () => {
    if (!f.community || !chosen) return toast({ title: 'Choose a community and a product', variant: 'destructive' });
    const { error } = await db.rpc('propose_community_deal', {
      p_community: f.community, p_product: chosen.product_id, p_offer: chosen.offer_id, p_price: Number(f.price),
      p_target: Number(f.target), p_max: f.max ? Number(f.max) : null, p_ends: f.ends, p_note: f.note || null,
    });
    if (error) return toast({ title: 'Not sent', description: error.message, variant: 'destructive' });
    toast({ title: 'Sent to the community manager for approval' });
    setOpen(false);
    qc.invalidateQueries({ queryKey: ['my-group-deals'] });
  };
  const cancel = async (id: string) => {
    if (!window.confirm('Cancel this deal? Members lose the group price.')) return;
    const { error } = await db.rpc('review_community_deal', { p_id: id, p_action: 'cancel' });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    qc.invalidateQueries({ queryKey: ['my-group-deals'] });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Group deals</h1>
          <p className="text-muted-foreground">Offer a lower price to a residential community. Members pledge quantities; once they reach your target, they can buy at the deal price.</p>
        </div>
        <Button onClick={() => { setF({ community: '', item: '', price: '', target: '', max: '', ends: inDays(14), note: '' }); setOpen(true); }}><Plus className="mr-1 h-4 w-4" />New group deal</Button>
      </div>

      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow><TableHead>Product</TableHead><TableHead>Community</TableHead><TableHead className="text-right">Price</TableHead><TableHead>Pledges</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {deals.data?.length === 0 && <TableRow><TableCell colSpan={6} className="text-muted-foreground">No group deals yet.</TableCell></TableRow>}
            {deals.data?.map((d) => (
              <TableRow key={d.deal_id}>
                <TableCell className="font-medium">{d.product_name}</TableCell>
                <TableCell>{d.community_name}</TableCell>
                <TableCell className="text-right tabular-nums">{inr(d.deal_price)}<br /><s className="text-xs text-muted-foreground">{inr(d.list_price)}</s></TableCell>
                <TableCell className="tabular-nums">{d.pledged} / {d.target_qty}<span className="block text-xs text-muted-foreground">{d.pledgers} households</span></TableCell>
                <TableCell><Badge variant={STATUS[d.status]?.[1]}>{STATUS[d.status]?.[0] ?? d.status}</Badge>{d.review_note && <span className="block text-xs text-muted-foreground">{d.review_note}</span>}</TableCell>
                <TableCell>{['proposed', 'live', 'unlocked'].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => cancel(d.deal_id)}>Cancel</Button>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>New group deal</DialogTitle><DialogDescription>The community manager approves it before residents see it.</DialogDescription></DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="gd-c">Community</Label>
              <Select value={f.community} onValueChange={(v) => setF({ ...f, community: v })}>
                <SelectTrigger id="gd-c"><SelectValue placeholder="Choose a community" /></SelectTrigger>
                <SelectContent>{communities.data?.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.city ? ` — ${c.city}` : ''}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="gd-p">Product</Label>
              <Select value={f.item} onValueChange={(v) => setF({ ...f, item: v })}>
                <SelectTrigger id="gd-p"><SelectValue placeholder="Choose one of your products" /></SelectTrigger>
                <SelectContent>{sellable.map((i) => <SelectItem key={key(i)} value={key(i)}>{i.name} — {inr(i.price)}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label htmlFor="gd-pr">Group price (₹)</Label>
              <Input id="gd-pr" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
              {chosen && Number(f.price) > 0 && <p className="text-xs text-muted-foreground">{Math.round((1 - Number(f.price) / Number(chosen.price)) * 100)}% off your normal price</p>}</div>
            <div className="space-y-1.5"><Label htmlFor="gd-t">Unlocks at (total units)</Label>
              <Input id="gd-t" inputMode="numeric" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="gd-m">Limit per household</Label>
              <Input id="gd-m" inputMode="numeric" placeholder="No limit" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="gd-e">Last day</Label>
              <Input id="gd-e" type="date" min={inDays(1)} max={inDays(120)} value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="gd-n">Note for residents</Label>
              <Textarea id="gd-n" rows={2} placeholder="e.g. Free delivery to the clubhouse, installation available" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={save}>Send for approval</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SellerGroupDeals;
