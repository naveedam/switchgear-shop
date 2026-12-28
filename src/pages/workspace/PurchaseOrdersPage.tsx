import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { db, useWorkspace } from '@/hooks/useWorkspace';

interface PO {
  id: string; po_number: string; status: string; subtotal: number; tax_amount: number; total_amount: number;
  approval_limit: number | null; notes: string | null; required_by: string | null; created_by: string; created_at: string;
  decided_at: string | null; decision_note: string | null; order_id: string | null; rfq_id: string | null;
}
interface Item { id: string; seller_id: string; description: string | null; quantity: number; unit_price: number; tax_amount: number; total_price: number }

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n));
const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  pending_approval: { label: 'Waiting for approval', variant: 'secondary' },
  approved: { label: 'Approved', variant: 'default' },
  issued: { label: 'Issued', variant: 'default' },
  rejected: { label: 'Rejected', variant: 'destructive' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
};

const PurchaseOrdersPage: React.FC = () => {
  const { org, can, isLoading } = useWorkspace();
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('all');
  const [note, setNote] = useState('');
  const [limit, setLimit] = useState('');
  const openId = params.get('po');
  const orgId = org?.organisation_id;

  const pos = useQuery({
    enabled: !!orgId,
    queryKey: ['pos', orgId],
    queryFn: async (): Promise<PO[]> => {
      const { data, error } = await db.from('purchase_orders').select('*').eq('organisation_id', orgId).order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });
  const limitQ = useQuery({
    enabled: !!orgId,
    queryKey: ['po-limit', orgId],
    queryFn: async (): Promise<number | null> => {
      const { data, error } = await db.from('organisations').select('po_approval_limit').eq('id', orgId).single();
      if (error) throw error;
      return data?.po_approval_limit ?? null;
    },
  });
  useEffect(() => { setLimit(limitQ.data != null ? String(limitQ.data) : ''); }, [limitQ.data]);

  const items = useQuery({
    enabled: !!openId,
    queryKey: ['po-items', openId],
    queryFn: async (): Promise<Item[]> => {
      const { data, error } = await db.from('purchase_order_items').select('*').eq('po_id', openId);
      if (error) throw error;
      return data ?? [];
    },
  });
  const sellerIds = [...new Set((items.data ?? []).map((i) => i.seller_id))];
  const sellers = useQuery({
    enabled: sellerIds.length > 0,
    queryKey: ['po-sellers', sellerIds.join()],
    queryFn: async (): Promise<Record<string, string>> => {
      const { data } = await db.from('organisations').select('id, name').in('id', sellerIds);
      return Object.fromEntries((data ?? []).map((r: { id: string; name: string }) => [r.id, r.name]));
    },
  });

  const po = pos.data?.find((p) => p.id === openId);
  const canApprove = can('po.approve') && po?.status === 'pending_approval' && po.created_by !== user?.id;
  const list = (pos.data ?? []).filter((p) => tab === 'all' || (tab === 'waiting' ? p.status === 'pending_approval' : p.status === tab));
  const waiting = (pos.data ?? []).filter((p) => p.status === 'pending_approval').length;

  const refresh = () => { qc.invalidateQueries({ queryKey: ['pos', orgId] }); };
  const decide = async (approve: boolean) => {
    if (!po) return;
    const { error } = await db.rpc('decide_po', { p_po: po.id, p_approve: approve, p_note: note || null });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    toast({ title: approve ? `${po.po_number} approved and issued` : `${po.po_number} rejected` });
    setNote(''); refresh();
  };
  const cancel = async () => {
    if (!po || !window.confirm(`Cancel ${po.po_number}?`)) return;
    const { error } = await db.rpc('cancel_po', { p_po: po.id });
    if (error) return toast({ title: 'Not cancelled', description: error.message, variant: 'destructive' });
    refresh();
  };
  const saveLimit = async () => {
    const v = limit.trim() === '' ? null : Number(limit);
    if (v != null && (Number.isNaN(v) || v < 0)) return toast({ title: 'Enter an amount in rupees', variant: 'destructive' });
    const { error } = await db.rpc('set_po_approval_limit', { p_org: orgId, p_limit: v });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: v == null ? 'Approvals turned off' : `POs above ${inr(v)} now need approval` });
    qc.invalidateQueries({ queryKey: ['po-limit', orgId] });
  };

  if (isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (!org) return <div className="container-wide py-10">Sign in to see purchase orders.</div>;

  return (
    <div className="container-wide space-y-6 py-8">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/workspace" className="hover:text-primary">Workspace</Link><ChevronRight className="h-4 w-4" /><span className="text-foreground">Purchase orders</span>
      </nav>
      <div>
        <h1 className="text-2xl font-semibold md:text-3xl">Purchase orders</h1>
        <p className="text-muted-foreground">Raised when you accept supplier quotes. Above your approval limit, a second person approves before suppliers see the order.</p>
      </div>

      {can('org.manage') && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-lg"><ShieldCheck className="h-5 w-5" />Approval rule</CardTitle>
            <CardDescription>
              {limitQ.data == null ? 'No approval needed at the moment. Every PO is issued as soon as it’s raised.'
                : `POs above ${inr(limitQ.data)} (incl. GST) need approval from someone with approval rights, other than the person who raised it.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-2">
            <div><Label htmlFor="po-limit">Approve POs above (₹)</Label>
              <Input id="po-limit" className="w-48" inputMode="numeric" placeholder="No limit" value={limit} onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ''))} /></div>
            <Button variant="outline" onClick={saveLimit}>Save</Button>
            <p className="w-full text-xs text-muted-foreground">Owners, administrators and procurement managers can approve. Give people those roles on the <Link to="/account/team" className="underline">Team</Link> page.</p>
          </CardContent>
        </Card>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="waiting">Waiting{waiting ? ` (${waiting})` : ''}</TabsTrigger>
          <TabsTrigger value="issued">Issued</TabsTrigger>
          <TabsTrigger value="rejected">Rejected</TabsTrigger>
        </TabsList>
      </Tabs>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader><TableRow><TableHead>PO</TableHead><TableHead>Raised</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {pos.isLoading && <TableRow><TableCell colSpan={4} className="text-muted-foreground">Loading…</TableCell></TableRow>}
              {!pos.isLoading && list.length === 0 && (
                <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                  No purchase orders. Accept quotes on an <Link to="/buyer/rfqs" className="underline">RFQ</Link> to raise one.
                </TableCell></TableRow>
              )}
              {list.map((p) => (
                <TableRow key={p.id} className="cursor-pointer" onClick={() => setParams({ po: p.id })}>
                  <TableCell><button type="button" className="font-medium text-primary hover:underline" onClick={() => setParams({ po: p.id })}>{p.po_number}</button>
                    {p.notes && <div className="max-w-xs truncate text-xs text-muted-foreground">{p.notes}</div>}</TableCell>
                  <TableCell className="text-sm">{new Date(p.created_at).toLocaleDateString('en-IN')}</TableCell>
                  <TableCell className="text-right tabular-nums">{inr(p.total_amount)}</TableCell>
                  <TableCell><Badge variant={STATUS[p.status]?.variant ?? 'outline'}>{STATUS[p.status]?.label ?? p.status}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Sheet open={!!po} onOpenChange={(o) => { if (!o) { setParams({}); setNote(''); } }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          {po && (
            <>
              <SheetHeader>
                <SheetTitle>{po.po_number}</SheetTitle>
                <div><Badge variant={STATUS[po.status]?.variant ?? 'outline'}>{STATUS[po.status]?.label}</Badge></div>
              </SheetHeader>
              <div className="mt-6 space-y-6">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div><dt className="text-muted-foreground">Raised</dt><dd>{new Date(po.created_at).toLocaleString('en-IN')}</dd></div>
                  {po.required_by && <div><dt className="text-muted-foreground">Needed by</dt><dd>{new Date(po.required_by).toLocaleDateString('en-IN')}</dd></div>}
                  {po.approval_limit != null && <div><dt className="text-muted-foreground">Approval limit</dt><dd>{inr(po.approval_limit)}</dd></div>}
                  {po.decided_at && <div><dt className="text-muted-foreground">Decided</dt><dd>{new Date(po.decided_at).toLocaleString('en-IN')}</dd></div>}
                </dl>
                {po.notes && <p className="text-sm">{po.notes}</p>}
                {po.decision_note && <p className="rounded-md bg-secondary p-3 text-sm">Approver: {po.decision_note}</p>}

                {sellerIds.map((sid) => {
                  const rows = (items.data ?? []).filter((i) => i.seller_id === sid);
                  return (
                    <div key={sid}>
                      <h3 className="font-semibold">{sellers.data?.[sid] ?? 'Supplier'}</h3>
                      <ul className="mt-2 divide-y rounded-md border text-sm">
                        {rows.map((i) => (
                          <li key={i.id} className="flex justify-between gap-3 px-3 py-2">
                            <span className="min-w-0">{i.description ?? 'Item'}<span className="block text-xs text-muted-foreground">{Number(i.quantity)} × {inr(i.unit_price)}</span></span>
                            <span className="shrink-0 tabular-nums">{inr(i.total_price)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}

                <dl className="space-y-1 border-t pt-3 text-sm">
                  <div className="flex justify-between"><dt className="text-muted-foreground">Before GST</dt><dd className="tabular-nums">{inr(po.subtotal)}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">GST</dt><dd className="tabular-nums">{inr(po.tax_amount)}</dd></div>
                  <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{inr(po.total_amount)}</dd></div>
                </dl>

                {canApprove && (
                  <div className="space-y-2 rounded-md border p-4">
                    <Label htmlFor="po-note">Note (required to reject)</Label>
                    <Textarea id="po-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                    <div className="flex gap-2">
                      <Button onClick={() => decide(true)}>Approve and issue</Button>
                      <Button variant="outline" onClick={() => decide(false)}>Reject</Button>
                    </div>
                  </div>
                )}
                {po.status === 'pending_approval' && po.created_by === user?.id && (
                  <div className="flex items-center justify-between gap-2 rounded-md bg-secondary p-3 text-sm">
                    <span>Waiting for someone else to approve.</span>
                    <Button size="sm" variant="ghost" onClick={cancel}>Cancel PO</Button>
                  </div>
                )}
                {po.order_id && <Button asChild variant="outline" className="w-full"><Link to="/orders">Track the order</Link></Button>}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default PurchaseOrdersPage;
