import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { db, useWorkspace } from '@/hooks/useWorkspace';
import { usePageMeta } from '@/hooks/usePageMeta';
import { ACCEPTANCE, CREDIT_STATUS, TREDS_PLATFORMS, TREDS_STATUS, TURNOVER, errMsg, inr } from '@/components/credit/creditShared';

interface Summary {
  status: string; credit_limit?: number; max_credit_days?: number; used?: number; available?: number;
  requested_limit?: number; requested_days?: number; treds_registered?: boolean; treds_platform?: string | null;
  decision_note?: string | null;
}
interface Inv { id: string; invoice_number: string; seller_name: string; total_amount: number; created_at: string;
  due_date: string | null; credit_days: number; buyer_acceptance: string; dispute_reason: string | null; treds_status: string }

const d = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-IN') : '—');

/** Buyer workspace: apply for credit terms, see the limit, accept or dispute invoices raised on terms. */
const CreditTermsPage: React.FC = () => {
  const { org, can, isLoading } = useWorkspace();
  const { toast } = useToast();
  const qc = useQueryClient();
  usePageMeta({ title: 'Credit terms', noindex: true });
  const orgId = org?.organisation_id;

  const summary = useQuery({
    enabled: !!orgId, queryKey: ['credit-summary', orgId],
    queryFn: async (): Promise<Summary> => {
      const { data, error } = await db.rpc('my_credit_summary', { p_org: orgId });
      if (error) throw error; return data;
    },
  });
  const invoices = useQuery({
    enabled: !!orgId, queryKey: ['credit-invoices', orgId],
    queryFn: async (): Promise<Inv[]> => {
      const { data, error } = await db.rpc('org_credit_invoices', { p_org: orgId });
      if (error) throw error; return data ?? [];
    },
  });

  const [turnover, setTurnover] = useState('');
  const [limit, setLimit] = useState('');
  const [days, setDays] = useState('30');
  const [treds, setTreds] = useState(false);
  const [platform, setPlatform] = useState('');
  const [ref, setRef] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [disputing, setDisputing] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  if (isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (!org) return <Navigate to="/onboarding" replace />;

  const apply = async () => {
    setBusy(true);
    const { error } = await db.rpc('apply_for_credit', {
      p_org: orgId, p_turnover: turnover || null, p_limit: Number(limit) || null, p_days: Number(days) || null,
      p_treds: treds, p_platform: treds ? platform || null : null, p_treds_ref: ref, p_contact: contact,
    });
    setBusy(false);
    if (error) return toast({ title: 'Not sent', description: errMsg(error), variant: 'destructive' });
    toast({ title: 'Application sent', description: 'We will review it and tell you the approved limit.' });
    qc.invalidateQueries({ queryKey: ['credit-summary', orgId] });
  };

  const respond = async (id: string, accept: boolean) => {
    const { error } = await db.rpc('respond_to_invoice', { p_invoice: id, p_accept: accept, p_reason: accept ? null : reason });
    if (error) return toast({ title: 'Not saved', description: errMsg(error), variant: 'destructive' });
    toast({ title: accept ? 'Invoice accepted' : 'Invoice disputed', description: accept ? 'The seller has been told.' : 'The seller will review your note.' });
    setDisputing(null); setReason('');
    qc.invalidateQueries({ queryKey: ['credit-invoices', orgId] }); qc.invalidateQueries({ queryKey: ['credit-summary', orgId] });
  };

  const s = summary.data;
  const canApply = can('billing.manage') && s && ['none', 'rejected', 'suspended', 'applied'].includes(s.status);

  return (
    <div className="container-wide max-w-5xl py-8">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/workspace" className="hover:text-primary">{org.name}</Link><ChevronRight className="h-4 w-4" /><span className="text-foreground">Credit terms</span>
      </nav>
      <h1 className="mt-3 text-2xl font-semibold">Credit terms</h1>
      <p className="mt-1 max-w-2xl text-muted-foreground">Order now and pay on the due date. MSME suppliers can be paid early through TReDS once you accept their invoice.</p>

      {summary.isLoading ? <p className="mt-6 text-sm text-muted-foreground">Loading…</p> : summary.error ? (
        <p className="mt-6 text-sm text-destructive">{errMsg(summary.error)}</p>
      ) : s && (
        <div className="mt-6 grid gap-4 sm:grid-cols-4">
          <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Status</p><p className="mt-1 text-lg font-semibold">{CREDIT_STATUS[s.status] ?? s.status}</p></CardContent></Card>
          <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Limit</p><p className="mt-1 text-lg font-semibold">{s.status === 'approved' ? inr(s.credit_limit) : '—'}</p></CardContent></Card>
          <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Available</p><p className="mt-1 text-lg font-semibold">{s.status === 'approved' ? inr(s.available) : '—'}</p></CardContent></Card>
          <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Up to</p><p className="mt-1 text-lg font-semibold">{s.status === 'approved' ? `${s.max_credit_days} days` : '—'}</p></CardContent></Card>
          {s.decision_note && <p className="text-sm text-muted-foreground sm:col-span-4">Note from us: {s.decision_note}</p>}
        </div>
      )}

      {canApply && (
        <Card className="mt-8">
          <CardHeader>
            <CardTitle>{s?.status === 'applied' ? 'Update your application' : 'Apply for credit terms'}</CardTitle>
            <CardDescription>Your finance or admin users can apply. We review applications within two working days.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div><Label>Annual turnover</Label>
              <Select value={turnover} onValueChange={setTurnover}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{Object.entries(TURNOVER).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select></div>
            <div><Label htmlFor="cl">Credit limit you need (₹)</Label><Input id="cl" type="number" min={1} value={limit} onChange={(e) => setLimit(e.target.value)} /></div>
            <div><Label htmlFor="cd">Credit period (days)</Label><Input id="cd" type="number" min={1} max={180} value={days} onChange={(e) => setDays(e.target.value)} /></div>
            <div><Label htmlFor="fc">Finance contact (name, email or phone)</Label><Input id="fc" value={contact} onChange={(e) => setContact(e.target.value)} /></div>
            <div className="flex items-center justify-between rounded-md border p-4 sm:col-span-2">
              <div><p className="font-medium">We are registered on TReDS</p>
                <p className="text-sm text-muted-foreground">Required for companies with turnover over ₹250 crore.</p></div>
              <Switch checked={treds} onCheckedChange={setTreds} aria-label="Registered on TReDS" />
            </div>
            {treds && (<>
              <div><Label>TReDS platform</Label>
                <Select value={platform} onValueChange={setPlatform}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{TREDS_PLATFORMS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select></div>
              <div><Label htmlFor="tr">Your buyer ID on that platform</Label><Input id="tr" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
            </>)}
            <div className="sm:col-span-2"><Button onClick={apply} disabled={busy}>{busy ? 'Sending…' : 'Send application'}</Button></div>
          </CardContent>
        </Card>
      )}

      <h2 className="mt-10 text-lg font-semibold">Invoices on credit terms</h2>
      {invoices.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Loading…</p> : !invoices.data?.length ? (
        <p className="mt-3 text-sm text-muted-foreground">No invoices on credit terms yet.</p>
      ) : (
        <Table className="mt-3">
          <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Supplier</TableHead><TableHead className="text-right">Amount</TableHead>
            <TableHead>Due</TableHead><TableHead>Your response</TableHead><TableHead>TReDS</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {invoices.data.map((i) => (
              <React.Fragment key={i.id}>
                <TableRow>
                  <TableCell className="font-medium">{i.invoice_number}</TableCell>
                  <TableCell>{i.seller_name}</TableCell>
                  <TableCell className="text-right">{inr(i.total_amount)}</TableCell>
                  <TableCell>{d(i.due_date)} <span className="text-muted-foreground">({i.credit_days} days)</span></TableCell>
                  <TableCell><Badge variant={i.buyer_acceptance === 'pending' ? 'default' : 'secondary'}>{ACCEPTANCE[i.buyer_acceptance]}</Badge></TableCell>
                  <TableCell className="text-sm">{TREDS_STATUS[i.treds_status]}</TableCell>
                  <TableCell className="text-right">
                    {can('billing.manage') && ['pending', 'disputed'].includes(i.buyer_acceptance) && (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" onClick={() => respond(i.id, true)}>Accept</Button>
                        {i.buyer_acceptance === 'pending' && <Button size="sm" variant="outline" onClick={() => { setDisputing(i.id); setReason(''); }}>Dispute</Button>}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
                {disputing === i.id && (
                  <TableRow><TableCell colSpan={7}>
                    <Label htmlFor={`r-${i.id}`}>What is wrong with this invoice?</Label>
                    <Textarea id={`r-${i.id}`} className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <div className="mt-2 flex gap-2"><Button size="sm" variant="destructive" onClick={() => respond(i.id, false)}>Send dispute</Button>
                      <Button size="sm" variant="ghost" onClick={() => setDisputing(null)}>Cancel</Button></div>
                  </TableCell></TableRow>
                )}
                {i.buyer_acceptance === 'disputed' && i.dispute_reason && disputing !== i.id && (
                  <TableRow><TableCell colSpan={7} className="text-sm text-muted-foreground">Your dispute: {i.dispute_reason}</TableCell></TableRow>
                )}
              </React.Fragment>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
};

export default CreditTermsPage;
