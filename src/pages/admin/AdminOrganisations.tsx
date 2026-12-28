import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { db, ORG_TYPE_LABEL } from '@/hooks/useWorkspace';

interface Row { id: string; name: string; org_type: string; gstin: string | null; gst_verified: boolean; status: string; city: string | null; members: number; onboarded: boolean; created_at: string; owner_email: string | null }

const TYPES = ['buyer', 'contractor', 'developer', 'fm', 'interior', 'resident_household', 'supplier', 'platform'];
const EDITABLE_TYPES = ['buyer', 'contractor', 'developer', 'fm', 'interior', 'resident_household'];

const AdminOrganisations: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');

  const rows = useQuery({
    queryKey: ['admin-orgs', q, type],
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await db.rpc('admin_organisations', { p_search: q.trim() || null, p_type: type === 'all' ? null : type });
      if (error) throw error;
      return data ?? [];
    },
  });

  const set = async (r: Row, args: { p_status?: string; p_gst_verified?: boolean; p_type?: string }, done: string) => {
    const { error } = await db.rpc('admin_set_organisation', { p_org: r.id, p_status: null, p_gst_verified: null, p_type: null, ...args });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    toast({ title: done, description: r.name });
    qc.invalidateQueries({ queryKey: ['admin-orgs'] });
  };

  const counts = (rows.data ?? []).reduce<Record<string, number>>((m, r) => ({ ...m, [r.org_type]: (m[r.org_type] ?? 0) + 1 }), {});

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Organisations</h1>
        <p className="text-muted-foreground">Every company, household and supplier on the platform. Verify GSTINs, change company type, suspend accounts.</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search name or GSTIN" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search organisations" />
        </div>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-56" aria-label="Type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {TYPES.map((t) => <SelectItem key={t} value={t}>{ORG_TYPE_LABEL[t] ?? t}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {type === 'all' && rows.data && (
        <p className="text-sm text-muted-foreground">
          {Object.entries(counts).map(([k, n]) => `${ORG_TYPE_LABEL[k] ?? k}: ${n}`).join(' · ')}
        </p>
      )}

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organisation</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>GSTIN</TableHead>
                <TableHead className="text-right">Members</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-40" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.isLoading && <TableRow><TableCell colSpan={6} className="text-muted-foreground">Loading…</TableCell></TableRow>}
              {rows.error && <TableRow><TableCell colSpan={6} className="text-destructive">{(rows.error as Error).message}</TableCell></TableRow>}
              {rows.data?.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.owner_email ?? '—'}{r.city ? ` · ${r.city}` : ''} · joined {new Date(r.created_at).toLocaleDateString('en-IN')}
                      {!r.onboarded && ['buyer', 'contractor', 'developer', 'fm', 'interior'].includes(r.org_type) ? ' · setup not finished' : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    {EDITABLE_TYPES.includes(r.org_type) ? (
                      <Select value={r.org_type} onValueChange={(v) => set(r, { p_type: v }, 'Type changed')}>
                        <SelectTrigger className="h-8 w-52"><SelectValue /></SelectTrigger>
                        <SelectContent>{EDITABLE_TYPES.map((t) => <SelectItem key={t} value={t}>{ORG_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
                      </Select>
                    ) : <span className="text-sm">{ORG_TYPE_LABEL[r.org_type] ?? r.org_type}</span>}
                  </TableCell>
                  <TableCell>
                    {r.gstin ? (
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs">{r.gstin}</span>
                        {r.gst_verified
                          ? <BadgeCheck className="h-4 w-4 text-verified" aria-label="GST verified" />
                          : r.org_type !== 'platform' && <Button size="sm" variant="outline" className="h-7" onClick={() => set(r, { p_gst_verified: true }, 'GSTIN marked verified')}>Verify</Button>}
                      </div>
                    ) : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.members}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === 'active' ? 'default' : r.status === 'pending' ? 'secondary' : 'destructive'} className="capitalize">{r.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {r.org_type !== 'platform' && (r.status === 'active'
                      ? <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Suspend ${r.name}? They won’t be able to buy or sell.`)) set(r, { p_status: 'suspended' }, 'Suspended'); }}>Suspend</Button>
                      : <Button size="sm" variant="ghost" onClick={() => set(r, { p_status: 'active' }, 'Activated')}>Activate</Button>)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Verify a GSTIN only after checking it on the GST portal (services.gst.gov.in → Search Taxpayer). Showing the latest 500.</p>
    </div>
  );
};

export default AdminOrganisations;
