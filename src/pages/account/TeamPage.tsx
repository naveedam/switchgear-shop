/* eslint-disable @typescript-eslint/no-explicit-any -- untyped RPCs until types.ts is regenerated */
import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, MessageCircle, Trash2, UserPlus } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';

// RPCs/tables added in Phase 1b/1c are not in the generated types yet.
const db = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: any }>;
  from: (t: string) => any;
};

interface MyOrg { organisation_id: string; name: string; org_type: string; role_code: string; role_name: string; permissions: string[] }
interface Member { member_id: string; user_id: string; email: string; name: string; role_code: string; role_name: string; joined_at: string; scopes: { scope_type: string; scope_id: string }[]; is_me: boolean }
interface Role { code: string; name: string; org_types: string[]; description: string | null; is_owner: boolean; sort_order: number }
interface Invitation { id: string; email: string; role_code: string; token: string; expires_at: string; status: string }
interface Project { id: string; name: string }

const ORG_TYPE_LABEL: Record<string, string> = {
  platform: 'Platform', supplier: 'Supplier', buyer: 'Buyer', contractor: 'Contractor', developer: 'Developer',
  fm: 'Facility management', interior: 'Interiors', resident_household: 'Household',
};

const inviteLink = (token: string) => `${window.location.origin}/invite/${token}`;
const errorText = (e: any) => e?.message ?? 'Something went wrong';

const TeamPage: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [orgId, setOrgId] = useState<string>('');

  const orgs = useQuery({
    queryKey: ['my-orgs'],
    queryFn: async (): Promise<MyOrg[]> => {
      const { data, error } = await db.rpc('my_organisations');
      if (error) throw error;
      return data ?? [];
    },
  });
  useEffect(() => {
    if (!orgId && orgs.data?.length) setOrgId(orgs.data[0].organisation_id);
  }, [orgs.data, orgId]);

  const org = orgs.data?.find((o) => o.organisation_id === orgId);
  const canManage = !!org?.permissions.includes('members.manage');
  const isOwner = org?.role_code === 'owner' || org?.role_code === 'platform_admin';

  const members = useQuery({
    enabled: !!orgId,
    queryKey: ['org-members', orgId],
    queryFn: async (): Promise<Member[]> => {
      const { data, error } = await db.rpc('org_members_list', { p_org: orgId });
      if (error) throw error;
      return data ?? [];
    },
  });

  const roles = useQuery({
    queryKey: ['roles'],
    staleTime: Infinity,
    queryFn: async (): Promise<Role[]> => {
      const { data, error } = await db.from('roles').select('*').order('sort_order');
      if (error) throw error;
      return data ?? [];
    },
  });

  const invitations = useQuery({
    enabled: !!orgId && canManage,
    queryKey: ['org-invitations', orgId],
    queryFn: async (): Promise<Invitation[]> => {
      const { data, error } = await db.from('organisation_invitations')
        .select('id, email, role_code, token, expires_at, status')
        .eq('organisation_id', orgId).eq('status', 'pending').order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const projects = useQuery({
    enabled: !!orgId && canManage,
    queryKey: ['org-projects', orgId],
    queryFn: async (): Promise<Project[]> => {
      const { data, error } = await db.from('projects').select('id, name').eq('organisation_id', orgId).order('name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const allowedRoles = useMemo(
    () => (roles.data ?? []).filter((r) => org && r.org_types.includes(org.org_type) && (!r.is_owner || isOwner)),
    [roles.data, org, isOwner],
  );
  const roleName = (code: string) => roles.data?.find((r) => r.code === code)?.name ?? code;
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? 'a project';

  // ---- invite form
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [projectScope, setProjectScope] = useState<string>('all');
  const [lastLink, setLastLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['org-members', orgId] });
    qc.invalidateQueries({ queryKey: ['org-invitations', orgId] });
  };

  const sendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!role) { toast({ title: 'Choose a role', variant: 'destructive' }); return; }
    setBusy(true);
    const scopes = projectScope === 'all' ? [] : [{ scope_type: 'project', scope_id: projectScope }];
    const { data: id, error } = await db.rpc('invite_member', { p_org: orgId, p_email: email, p_role: role, p_scopes: scopes });
    if (error) { setBusy(false); toast({ title: 'Invitation not created', description: errorText(error), variant: 'destructive' }); return; }
    const { data: inv } = await db.from('organisation_invitations').select('token').eq('id', id).single();
    setBusy(false);
    if (inv?.token) {
      const link = inviteLink(inv.token);
      setLastLink(link);
      navigator.clipboard?.writeText(link).catch(() => undefined);
    }
    toast({ title: 'Invitation created', description: 'Link copied. Send it to them by email or WhatsApp.' });
    setEmail(''); setProjectScope('all');
    refresh();
  };

  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    const { error } = await db.rpc(fn, args);
    if (error) toast({ title: 'Not done', description: errorText(error), variant: 'destructive' });
    else { toast({ title: done }); refresh(); qc.invalidateQueries({ queryKey: ['my-orgs'] }); }
  };

  const share = (link: string) =>
    window.open(`https://wa.me/?text=${encodeURIComponent(`You're invited to join ${org?.name} on ${window.location.host}: ${link}`)}`, '_blank', 'noopener');

  if (orgs.isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (orgs.error) return <div className="container-wide py-10 text-destructive">{errorText(orgs.error)}</div>;
  if (!orgs.data?.length) {
    return (
      <div className="container-wide py-10">
        <h1 className="text-2xl font-semibold">Team</h1>
        <p className="mt-2 text-muted-foreground">Your account isn’t linked to a company yet. Complete your profile to set one up.</p>
      </div>
    );
  }

  return (
    <div className="container-wide space-y-6 py-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold md:text-3xl">Team</h1>
          <p className="text-muted-foreground">Who can buy, approve and manage projects for your company.</p>
        </div>
        {orgs.data.length > 1 && (
          <div className="w-full md:w-72">
            <Label htmlFor="org">Company</Label>
            <Select value={orgId} onValueChange={(v) => { setOrgId(v); setLastLink(null); }}>
              <SelectTrigger id="org"><SelectValue /></SelectTrigger>
              <SelectContent>
                {orgs.data.map((o) => <SelectItem key={o.organisation_id} value={o.organisation_id}>{o.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {org && (
        <p className="text-sm">
          <span className="font-semibold">{org.name}</span>
          <span className="text-muted-foreground"> · {ORG_TYPE_LABEL[org.org_type] ?? org.org_type} · you are {org.role_name}</span>
        </p>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg"><UserPlus className="h-5 w-5" /> Invite someone</CardTitle>
            <CardDescription>They’ll get a link to join. It works only for the email you enter and expires in 14 days.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={sendInvite} className="grid gap-4 md:grid-cols-[2fr_1.5fr_1.5fr_auto] md:items-end">
              <div>
                <Label htmlFor="inv-email">Email</Label>
                <Input id="inv-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
              </div>
              <div>
                <Label htmlFor="inv-role">Role</Label>
                <Select value={role} onValueChange={setRole}>
                  <SelectTrigger id="inv-role"><SelectValue placeholder="Choose a role" /></SelectTrigger>
                  <SelectContent>
                    {allowedRoles.map((r) => (
                      <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="inv-scope">Projects</Label>
                <Select value={projectScope} onValueChange={setProjectScope}>
                  <SelectTrigger id="inv-scope"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All projects</SelectItem>
                    {(projects.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>Only {p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'}</Button>
            </form>
            {role && <p className="mt-2 text-xs text-muted-foreground">{allowedRoles.find((r) => r.code === role)?.description}</p>}
            {lastLink && (
              <div className="mt-4 flex flex-col gap-2 rounded-md border bg-secondary/40 p-3 sm:flex-row sm:items-center">
                <code className="min-w-0 flex-1 truncate text-xs">{lastLink}</code>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(lastLink)}><Copy className="mr-1 h-4 w-4" /> Copy</Button>
                  <Button size="sm" variant="outline" onClick={() => share(lastLink)}><MessageCircle className="mr-1 h-4 w-4" /> WhatsApp</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-lg">Members</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0 md:p-6 md:pt-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="hidden md:table-cell">Access</TableHead>
                {canManage && <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(members.data ?? []).map((m) => (
                <TableRow key={m.member_id}>
                  <TableCell>
                    <div className="font-medium">{m.name}{m.is_me && <Badge variant="secondary" className="ml-2">You</Badge>}</div>
                    <div className="text-xs text-muted-foreground">{m.email}</div>
                  </TableCell>
                  <TableCell>
                    {canManage && !m.is_me ? (
                      <Select value={m.role_code} onValueChange={(v) => run('change_member_role', { p_member: m.member_id, p_role: v }, 'Role updated')}>
                        <SelectTrigger className="h-8 w-44"><SelectValue>{m.role_name}</SelectValue></SelectTrigger>
                        <SelectContent>
                          {allowedRoles.concat((roles.data ?? []).filter((r) => r.code === m.role_code && !allowedRoles.includes(r)))
                            .map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    ) : m.role_name}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                    {m.scopes.filter((s) => s.scope_type === 'project').length === 0
                      ? 'All projects'
                      : m.scopes.filter((s) => s.scope_type === 'project').map((s) => projectName(s.scope_id)).join(', ')}
                  </TableCell>
                  {canManage && (
                    <TableCell>
                      {!m.is_me && (
                        <Button
                          size="icon" variant="ghost" aria-label={`Remove ${m.name}`}
                          onClick={() => { if (window.confirm(`Remove ${m.name} from ${org?.name}?`)) run('remove_member', { p_member: m.member_id }, 'Member removed'); }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {canManage && (invitations.data?.length ?? 0) > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-lg">Waiting to join</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {invitations.data!.map((i) => (
              <div key={i.id} className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="font-medium">{i.email}</div>
                  <div className="text-xs text-muted-foreground">
                    {roleName(i.role_code)} · expires {new Date(i.expires_at).toLocaleDateString('en-IN')}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(inviteLink(i.token)); toast({ title: 'Link copied' }); }}>
                    <Copy className="mr-1 h-4 w-4" /> Copy link
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => run('revoke_invitation', { p_invitation: i.id }, 'Invitation cancelled')}>Cancel</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {!canManage && (
        <p className="text-sm text-muted-foreground">Only owners and administrators can invite or remove members.</p>
      )}
    </div>
  );
};

export default TeamPage;
