import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  FolderKanban, FileUp, Send, ShoppingCart, Users, Building2, ClipboardList, PackageSearch, ArrowRight, Home, FileCheck2, BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { db, useWorkspace, ORG_TYPE_LABEL } from '@/hooks/useWorkspace';
import { usePageMeta } from '@/hooks/usePageMeta';

interface Summary { members: number; projects: number; sites: number; buildings: number; open_rfqs: number; orders_30d: number; spend_30d: number }

interface Action { label: string; text: string; to: string; icon: React.ReactNode; perm?: string }

const A = {
  projects:  { label: 'Projects', text: 'Drawings, BOQs and orders by project', to: '/buyer/projects', icon: <FolderKanban className="h-5 w-5" />, perm: 'projects.view' },
  drawing:   { label: 'Drawing to BOM', text: 'Upload a single-line diagram or BOQ', to: '/buyer/projects', icon: <FileUp className="h-5 w-5" />, perm: 'boq.manage' },
  rfqs:      { label: 'RFQs & quotes', text: 'Compare quotes from verified suppliers', to: '/buyer/rfqs', icon: <Send className="h-5 w-5" />, perm: 'rfq.create' },
  shop:      { label: 'Shop products', text: 'Buy at trade prices with GST invoices', to: '/products', icon: <ShoppingCart className="h-5 w-5" /> },
  orders:    { label: 'Orders', text: 'Track deliveries and invoices', to: '/orders', icon: <ClipboardList className="h-5 w-5" />, perm: 'orders.view' },
  sites:     { label: 'Sites & buildings', text: 'Every location you buy for', to: '/workspace/sites', icon: <Building2 className="h-5 w-5" />, perm: 'projects.view' },
  supplies:  { label: 'Order supplies', text: 'Housekeeping, PPE, tools and consumables', to: '/platform/facilities', icon: <PackageSearch className="h-5 w-5" /> },
  communities: { label: 'Community stores', text: 'A shop for the residents of your buildings', to: '/workspace/communities', icon: <Home className="h-5 w-5" />, perm: 'community.manage' },
  pos:       { label: 'Purchase orders', text: 'Approve and track POs', to: '/workspace/purchase-orders', icon: <FileCheck2 className="h-5 w-5" />, perm: 'orders.view' },
  credit:    { label: 'Credit terms', text: 'Order now, pay on the due date', to: '/workspace/credit', icon: <FileCheck2 className="h-5 w-5" />, perm: 'billing.manage' },
  spend:     { label: 'Spend analytics', text: 'Spend by month, supplier, trade and site', to: '/workspace/analytics', icon: <BarChart3 className="h-5 w-5" />, perm: 'orders.view' },
  team:      { label: 'Team', text: 'Invite colleagues and set who approves', to: '/account/team', icon: <Users className="h-5 w-5" /> },
} satisfies Record<string, Action>;

const BY_TYPE: Record<string, { headline: string; actions: Action[] }> = {
  developer:  { headline: 'Buy for every project and phase from one place.', actions: [A.projects, A.drawing, A.rfqs, A.pos, A.sites, A.orders, A.communities, A.credit, A.spend, A.team] },
  fm:         { headline: 'Keep every building you manage stocked and maintained.', actions: [A.sites, A.supplies, A.rfqs, A.pos, A.orders, A.communities, A.shop, A.credit, A.spend, A.team] },
  contractor: { headline: 'From drawing to delivery for every job.', actions: [A.drawing, A.projects, A.rfqs, A.pos, A.shop, A.orders, A.credit, A.spend, A.team] },
  interior:   { headline: 'Boards, finishes and hardware for every fit-out.', actions: [A.projects, A.rfqs, A.pos, A.shop, A.orders, A.sites, A.credit, A.spend, A.team] },
  resident_household: { headline: 'Home upgrades delivered to your flat.', actions: [A.shop, A.orders] },
  buyer:      { headline: 'Everything your premises need, with GST invoices.', actions: [A.shop, A.rfqs, A.pos, A.orders, A.projects, A.credit, A.spend, A.team] },
};

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

const WorkspacePage: React.FC = () => {
  const { orgs, org, choose, can, isLoading, error } = useWorkspace();
  usePageMeta({ title: org ? `${org.name} — workspace` : 'Workspace', noindex: true });

  const summary = useQuery({
    enabled: !!org && org.org_type !== 'supplier',
    queryKey: ['workspace-summary', org?.organisation_id],
    queryFn: async (): Promise<Summary> => {
      const { data, error: e } = await db.rpc('workspace_summary', { p_org: org!.organisation_id });
      if (e) throw e;
      return data;
    },
  });

  if (isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (error) return <div className="container-wide py-10 text-destructive">{(error as Error).message}</div>;
  if (!org) return <Navigate to="/onboarding" replace />;
  if (org.org_type === 'supplier') return <Navigate to="/seller" replace />;
  if (org.org_type === 'platform') return <Navigate to="/admin" replace />;

  const cfg = BY_TYPE[org.org_type] ?? BY_TYPE.buyer;
  const actions = cfg.actions.filter((a) => !a.perm || can(a.perm));
  const s = summary.data;
  const stats: [string, string | number | undefined][] = [
    [org.org_type === 'fm' ? 'Sites' : 'Projects', org.org_type === 'fm' ? s?.sites : s?.projects],
    ['Open RFQs', s?.open_rfqs],
    ['Orders (30 days)', s?.orders_30d],
    ...(can('orders.place') || can('billing.manage') ? [['Paid (30 days)', s ? inr(Number(s.spend_30d)) : undefined] as [string, string | undefined]] : []),
  ];

  return (
    <div className="container-wide space-y-8 py-8">
      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{ORG_TYPE_LABEL[org.org_type] ?? org.org_type} · {org.role_name}</p>
          <h1 className="text-2xl font-semibold md:text-3xl">{org.name}</h1>
          <p className="mt-1 text-muted-foreground">{cfg.headline}</p>
        </div>
        {orgs.filter((o) => o.org_type !== 'platform').length > 1 && (
          <Select value={org.organisation_id} onValueChange={choose}>
            <SelectTrigger className="w-full md:w-72" aria-label="Switch company"><SelectValue /></SelectTrigger>
            <SelectContent>
              {orgs.filter((o) => o.org_type !== 'platform').map((o) => (
                <SelectItem key={o.organisation_id} value={o.organisation_id}>{o.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </header>

      {!org.onboarding_completed_at && can('org.manage') && org.org_type !== 'resident_household' && (
        <Card className="border-signal/60 bg-signal/5">
          <CardContent className="flex flex-col gap-3 py-5 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="font-semibold">Finish setting up {org.name === 'New User' ? 'your company' : org.name}</p>
              <p className="text-sm text-muted-foreground">Tell us what you do and add your GSTIN, so quotes and invoices come out right.</p>
            </div>
            <Button asChild><Link to="/onboarding">Set up company</Link></Button>
          </CardContent>
        </Card>
      )}

      {org.org_type !== 'resident_household' && <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border bg-card p-4">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{value ?? '—'}</dd>
          </div>
        ))}
      </dl>}

      <section>
        <h2 className="text-lg font-semibold">Get things done</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {actions.map((a) => (
            <Link key={a.label} to={a.to}
              className="group flex items-start gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary focus-visible:border-primary">
              <span className="mt-0.5 text-primary">{a.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between font-medium">
                  {a.label}<ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </span>
                <span className="block text-sm text-muted-foreground">{a.text}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      {org.onboarding_completed_at && can('org.manage') && org.org_type !== 'resident_household' && (
        <p className="text-sm text-muted-foreground">
          <Link to="/onboarding" className="underline hover:text-primary">Edit company profile</Link>
        </p>
      )}
    </div>
  );
};

export default WorkspacePage;
