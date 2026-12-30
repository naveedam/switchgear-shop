import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Copy, Plus, Pencil, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { db, useWorkspace } from '@/hooks/useWorkspace';
import { DealApprovals } from '@/components/community/GroupDeals';

interface Community { id: string; slug: string; name: string; description: string | null; city: string | null; site_id: string | null; join_mode: string; join_code: string | null; status: string }
interface Member { member_id: string; email: string; name: string; building: string | null; unit_label: string; phone: string | null; status: string; joined_at: string }
type Form = { id?: string; name: string; slug: string; description: string; city: string; site_id: string; join_mode: string; join_code: string; status: string };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const JOIN: [string, string][] = [['approval', 'Approve each resident'], ['code', 'Joining code'], ['open', 'Anyone with the link']];
const STATUS: [string, string][] = [['draft', 'Draft (hidden)'], ['live', 'Live'], ['closed', 'Closed']];
const link = (slug: string) => `${window.location.origin}/communities/${slug}`;

const CommunitiesManagePage: React.FC = () => {
  const { org, can, isLoading } = useWorkspace();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState<Form | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const orgId = org?.organisation_id;

  const list = useQuery({
    enabled: !!orgId,
    queryKey: ['communities', orgId],
    queryFn: async (): Promise<Community[]> => {
      const { data, error } = await db.from('communities').select('*').eq('organisation_id', orgId).order('created_at');
      if (error) throw error;
      return data ?? [];
    },
  });
  const sites = useQuery({
    enabled: !!orgId,
    queryKey: ['sites', orgId],
    queryFn: async (): Promise<{ id: string; name: string }[]> => {
      const { data, error } = await db.from('sites').select('id, name').eq('organisation_id', orgId).is('deleted_at', null).order('name');
      if (error) throw error;
      return data ?? [];
    },
  });
  const members = useQuery({
    enabled: !!open,
    queryKey: ['community-members', open],
    queryFn: async (): Promise<Member[]> => {
      const { data, error } = await db.rpc('community_member_list', { p_community: open });
      if (error) throw error;
      return data ?? [];
    },
  });

  const save = async () => {
    if (!form || !orgId) return;
    if (!form.name.trim()) return toast({ title: 'Name is required', variant: 'destructive' });
    if (form.join_mode === 'code' && !form.join_code.trim()) return toast({ title: 'Set a joining code', variant: 'destructive' });
    const row = {
      name: form.name.trim(), slug: form.slug || slugify(form.name), description: form.description.trim() || null,
      city: form.city.trim() || null, site_id: form.site_id || null, join_mode: form.join_mode,
      join_code: form.join_mode === 'code' ? form.join_code.trim() : null, status: form.status, updated_at: new Date().toISOString(),
    };
    const { error } = form.id
      ? await db.from('communities').update(row).eq('id', form.id)
      : await db.from('communities').insert({ ...row, organisation_id: orgId });
    if (error) {
      const msg = /duplicate key/.test(error.message) ? 'That web address is taken. Change the link name.' : error.message;
      return toast({ title: 'Not saved', description: msg, variant: 'destructive' });
    }
    setForm(null);
    qc.invalidateQueries({ queryKey: ['communities', orgId] });
  };

  const review = async (m: Member, approve: boolean) => {
    const { error } = await db.rpc('review_community_member', { p_member: m.member_id, p_approve: approve });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    qc.invalidateQueries({ queryKey: ['community-members', open] });
  };

  if (isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (!org || !can('community.manage')) {
    return <div className="container-wide py-10">Community stores are run by developers and facility management companies. Ask your company’s owner for access.</div>;
  }

  return (
    <div className="container-wide space-y-6 py-8">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/workspace" className="hover:text-primary">Workspace</Link><ChevronRight className="h-4 w-4" /><span className="text-foreground">Community stores</span>
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold md:text-3xl">Community stores</h1>
          <p className="text-muted-foreground">A shop for the residents of each building you manage. Share the link; residents link their flat and buy.</p>
        </div>
        <Button onClick={() => setForm({ name: '', slug: '', description: '', city: org.city ?? '', site_id: '', join_mode: 'approval', join_code: '', status: 'draft' })}>
          <Plus className="mr-1 h-4 w-4" />New community store
        </Button>
      </div>

      {!!list.data?.length && <DealApprovals communityIds={list.data.map((c: { id: string }) => c.id)} />}

      {list.data?.length === 0 && <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No community stores yet.</CardContent></Card>}

      {list.data?.map((c) => (
        <Card key={c.id}>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2 text-lg">{c.name}
                <Badge variant={c.status === 'live' ? 'default' : 'secondary'}>{STATUS.find(([k]) => k === c.status)?.[1]}</Badge></CardTitle>
              <p className="mt-1 truncate text-sm text-muted-foreground">{link(c.slug)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(link(c.slug)); toast({ title: 'Link copied' }); }}><Copy className="mr-1 h-4 w-4" />Copy link</Button>
              <Button size="sm" variant="outline" onClick={() => setOpen(open === c.id ? null : c.id)}><Users className="mr-1 h-4 w-4" />Residents</Button>
              <Button size="sm" variant="ghost" aria-label={`Edit ${c.name}`}
                onClick={() => setForm({ id: c.id, name: c.name, slug: c.slug, description: c.description ?? '', city: c.city ?? '', site_id: c.site_id ?? '', join_mode: c.join_mode, join_code: c.join_code ?? '', status: c.status })}>
                <Pencil className="h-4 w-4" /></Button>
            </div>
          </CardHeader>
          {open === c.id && (
            <CardContent className="overflow-x-auto">
              {members.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : members.data?.length === 0 ? (
                <p className="text-sm text-muted-foreground">No residents yet. Share the link in your residents’ WhatsApp group.</p>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Resident</TableHead><TableHead>Flat</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
                  <TableBody>
                    {members.data?.map((m) => (
                      <TableRow key={m.member_id}>
                        <TableCell><div className="font-medium">{m.name}</div><div className="text-xs text-muted-foreground">{m.email}{m.phone ? ` · ${m.phone}` : ''}</div></TableCell>
                        <TableCell className="text-sm">{[m.building, m.unit_label].filter(Boolean).join(' · ')}</TableCell>
                        <TableCell><Badge variant={m.status === 'active' ? 'default' : m.status === 'pending' ? 'secondary' : 'outline'} className="capitalize">{m.status === 'pending' ? 'Waiting' : m.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          {m.status === 'pending' && (<div className="flex justify-end gap-2">
                            <Button size="sm" onClick={() => review(m, true)}>Approve</Button>
                            <Button size="sm" variant="ghost" onClick={() => review(m, false)}>Decline</Button></div>)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          )}
        </Card>
      ))}

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{form?.id ? 'Edit community store' : 'New community store'}</DialogTitle></DialogHeader>
          {form && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Label htmlFor="c-name">Community name</Label>
                <Input id="c-name" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: form.id ? form.slug : slugify(e.target.value) })} placeholder="e.g. Prestige Lakeside Habitat residents" /></div>
              <div className="sm:col-span-2"><Label htmlFor="c-slug">Link</Label>
                <div className="flex items-center gap-1 text-sm"><span className="shrink-0 text-muted-foreground">/communities/</span>
                  <Input id="c-slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: slugify(e.target.value) })} /></div></div>
              <div><Label htmlFor="c-site">Site (for the building list)</Label>
                <Select value={form.site_id || 'none'} onValueChange={(v) => setForm({ ...form, site_id: v === 'none' ? '' : v })}>
                  <SelectTrigger id="c-site"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No site</SelectItem>{(sites.data ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select></div>
              <div><Label htmlFor="c-city">City</Label><Input id="c-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
              <div><Label htmlFor="c-join">How residents join</Label>
                <Select value={form.join_mode} onValueChange={(v) => setForm({ ...form, join_mode: v })}>
                  <SelectTrigger id="c-join"><SelectValue /></SelectTrigger>
                  <SelectContent>{JOIN.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select></div>
              {form.join_mode === 'code' ? (
                <div><Label htmlFor="c-code">Joining code</Label><Input id="c-code" value={form.join_code} onChange={(e) => setForm({ ...form, join_code: e.target.value })} /></div>
              ) : <div />}
              <div><Label htmlFor="c-status">Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                  <SelectTrigger id="c-status"><SelectValue /></SelectTrigger>
                  <SelectContent>{STATUS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="sm:col-span-2"><Label htmlFor="c-desc">Message to residents</Label>
                <Textarea id="c-desc" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>Cancel</Button><Button onClick={save}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CommunitiesManagePage;
