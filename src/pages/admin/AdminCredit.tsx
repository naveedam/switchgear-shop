import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';
import { usePageMeta } from '@/hooks/usePageMeta';
import { CREDIT_STATUS, TURNOVER, errMsg, inr } from '@/components/credit/creditShared';

interface Row {
  organisation_id: string; org_name: string; gstin: string | null; status: string; turnover_band: string | null;
  requested_limit: number | null; requested_days: number | null; credit_limit: number | null; max_credit_days: number | null;
  treds_registered: boolean; treds_platform: string | null; treds_buyer_ref: string | null; finance_contact: string | null;
  applied_at: string; decided_at: string | null; decision_note: string | null; outstanding: number;
}

/** Admin: review buyer applications for credit terms, set limits, approve, reject or suspend. */
const AdminCredit: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  usePageMeta({ title: 'Credit terms — admin', noindex: true });
  const q = useQuery({
    queryKey: ['admin-credit'],
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await db.rpc('admin_credit_queue');
      if (error) throw error; return data ?? [];
    },
  });
  const [open, setOpen] = useState<Row | null>(null);
  const [limit, setLimit] = useState('');
  const [days, setDays] = useState('');
  const [note, setNote] = useState('');

  const start = (r: Row) => {
    setOpen(r); setLimit(String(r.credit_limit ?? r.requested_limit ?? '')); setDays(String(r.max_credit_days ?? r.requested_days ?? ''));
    setNote(r.decision_note ?? '');
  };
  const decide = async (decision: 'approved' | 'rejected' | 'suspended') => {
    if (!open) return;
    const { error } = await db.rpc('admin_decide_credit', { p_org: open.organisation_id, p_decision: decision,
      p_limit: Number(limit) || null, p_days: Number(days) || null, p_note: note });
    if (error) return toast({ title: 'Not saved', description: errMsg(error), variant: 'destructive' });
    toast({ title: `Marked ${CREDIT_STATUS[decision].toLowerCase()}`, description: open.org_name });
    setOpen(null); qc.invalidateQueries({ queryKey: ['admin-credit'] });
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Credit terms</h1>
        <p className="text-muted-foreground">Buyers who asked to order on credit. Approve a limit and the longest credit period.</p>
      </div>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : q.error ? (
        <p className="text-sm text-destructive">{errMsg(q.error)}</p>
      ) : !q.data?.length ? <p className="text-sm text-muted-foreground">No applications yet.</p> : (
        <Table>
          <TableHeader><TableRow><TableHead>Buyer</TableHead><TableHead>Status</TableHead><TableHead>Turnover</TableHead>
            <TableHead className="text-right">Asked</TableHead><TableHead className="text-right">Approved</TableHead>
            <TableHead className="text-right">Outstanding</TableHead><TableHead>TReDS</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {q.data.map((r) => (
              <TableRow key={r.organisation_id}>
                <TableCell><p className="font-medium">{r.org_name}</p><p className="text-xs text-muted-foreground">{r.gstin ?? 'No GSTIN'} · {r.finance_contact ?? 'No contact'}</p></TableCell>
                <TableCell><Badge variant={r.status === 'applied' ? 'default' : 'secondary'}>{CREDIT_STATUS[r.status]}</Badge></TableCell>
                <TableCell className="text-sm">{r.turnover_band ? TURNOVER[r.turnover_band] : '—'}</TableCell>
                <TableCell className="text-right text-sm">{inr(r.requested_limit)} · {r.requested_days ?? '—'} d</TableCell>
                <TableCell className="text-right text-sm">{r.status === 'approved' ? `${inr(r.credit_limit)} · ${r.max_credit_days} d` : '—'}</TableCell>
                <TableCell className="text-right text-sm">{inr(r.outstanding)}</TableCell>
                <TableCell className="text-sm">{r.treds_registered ? `${r.treds_platform}${r.treds_buyer_ref ? ` · ${r.treds_buyer_ref}` : ''}` : 'No'}</TableCell>
                <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => start(r)}>Review</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{open?.org_name}</DialogTitle>
            <DialogDescription>Asked for {inr(open?.requested_limit)} for {open?.requested_days} days.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="al">Approved limit (₹)</Label><Input id="al" type="number" value={limit} onChange={(e) => setLimit(e.target.value)} /></div>
            <div><Label htmlFor="ad">Longest credit period (days)</Label><Input id="ad" type="number" min={1} max={180} value={days} onChange={(e) => setDays(e.target.value)} /></div>
            <div className="sm:col-span-2"><Label htmlFor="an">Note to the buyer</Label><Textarea id="an" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => decide('rejected')}>Reject</Button>
            {open?.status === 'approved' && <Button variant="outline" onClick={() => decide('suspended')}>Suspend</Button>}
            <Button onClick={() => decide('approved')}>Approve</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminCredit;
