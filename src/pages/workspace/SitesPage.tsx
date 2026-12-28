import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Pencil, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { db, useWorkspace } from '@/hooks/useWorkspace';

interface Site { id: string; name: string; site_type: string; client_name: string | null; address: string | null; city: string | null; pincode: string | null; status: string }
interface Bld { id: string; site_id: string; name: string; building_type: string; floors: number | null; units: number | null; area_sqft: number | null }

const SITE_TYPES: [string, string][] = [
  ['project_site', 'Construction site'], ['managed_building', 'Managed building'], ['campus', 'Campus / tech park'],
  ['office', 'Office'], ['plant', 'Plant / factory'], ['residential_community', 'Residential community'],
  ['retail', 'Retail'], ['warehouse', 'Warehouse'], ['other', 'Other'],
];
const BLD_TYPES: [string, string][] = [
  ['commercial', 'Commercial'], ['residential', 'Residential'], ['mixed_use', 'Mixed use'], ['industrial', 'Industrial'],
  ['retail', 'Retail'], ['hospital', 'Hospital'], ['education', 'Education'], ['other', 'Other'],
];
const label = (list: [string, string][], k: string) => list.find(([v]) => v === k)?.[1] ?? k;

type SiteForm = { id?: string; name: string; site_type: string; client_name: string; address: string; city: string; pincode: string };
type BldForm = { id?: string; site_id: string; name: string; building_type: string; floors: string; units: string; area_sqft: string };

const SitesPage: React.FC = () => {
  const { org, can, isLoading } = useWorkspace();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [siteForm, setSiteForm] = useState<SiteForm | null>(null);
  const [bldForm, setBldForm] = useState<BldForm | null>(null);
  const orgId = org?.organisation_id;
  const canEdit = can('sites.manage');

  const sites = useQuery({
    enabled: !!orgId,
    queryKey: ['sites', orgId],
    queryFn: async (): Promise<Site[]> => {
      const { data, error } = await db.from('sites').select('*').eq('organisation_id', orgId).is('deleted_at', null).order('name');
      if (error) throw error;
      return data ?? [];
    },
  });
  const blds = useQuery({
    enabled: !!orgId,
    queryKey: ['buildings', orgId],
    queryFn: async (): Promise<Bld[]> => {
      const { data, error } = await db.from('buildings').select('*').eq('organisation_id', orgId).is('deleted_at', null).order('name');
      if (error) throw error;
      return data ?? [];
    },
  });
  const reload = () => { qc.invalidateQueries({ queryKey: ['sites', orgId] }); qc.invalidateQueries({ queryKey: ['buildings', orgId] }); qc.invalidateQueries({ queryKey: ['workspace-summary', orgId] }); };

  const saveSite = async () => {
    if (!siteForm || !orgId) return;
    if (!siteForm.name.trim()) return toast({ title: 'Name is required', variant: 'destructive' });
    if (siteForm.pincode && !/^[1-9]\d{5}$/.test(siteForm.pincode)) return toast({ title: 'PIN code should be 6 digits', variant: 'destructive' });
    const row = {
      name: siteForm.name.trim(), site_type: siteForm.site_type, client_name: siteForm.client_name.trim() || null,
      address: siteForm.address.trim() || null, city: siteForm.city.trim() || null, pincode: siteForm.pincode || null,
      updated_at: new Date().toISOString(),
    };
    const { error } = siteForm.id
      ? await db.from('sites').update(row).eq('id', siteForm.id)
      : await db.from('sites').insert({ ...row, organisation_id: orgId });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    setSiteForm(null); reload();
  };

  const saveBld = async () => {
    if (!bldForm) return;
    if (!bldForm.name.trim()) return toast({ title: 'Name is required', variant: 'destructive' });
    const num = (s: string) => (s.trim() === '' ? null : Number(s));
    const row = { site_id: bldForm.site_id, name: bldForm.name.trim(), building_type: bldForm.building_type,
      floors: num(bldForm.floors), units: num(bldForm.units), area_sqft: num(bldForm.area_sqft), organisation_id: orgId };
    const { error } = bldForm.id
      ? await db.from('buildings').update(row).eq('id', bldForm.id)
      : await db.from('buildings').insert(row);
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    setBldForm(null); reload();
  };

  if (isLoading || sites.isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (!org) return <div className="container-wide py-10">Sign in to see your sites.</div>;

  const newSite = (): SiteForm => ({ name: '', site_type: org.org_type === 'fm' ? 'managed_building' : 'project_site', client_name: '', address: '', city: org.city ?? '', pincode: '' });

  return (
    <div className="container-wide space-y-6 py-8">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/workspace" className="hover:text-primary">Workspace</Link><ChevronRight className="h-4 w-4" /><span className="text-foreground">Sites & buildings</span>
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold md:text-3xl">Sites & buildings</h1>
          <p className="text-muted-foreground">Every location {org.name} buys for. Team members can be limited to particular sites.</p>
        </div>
        {canEdit && <Button onClick={() => setSiteForm(newSite())}><Plus className="mr-1 h-4 w-4" />Add site</Button>}
      </div>

      {(sites.data ?? []).length === 0 ? (
        <Card><CardContent className="py-12 text-center">
          <Building2 className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-medium">No sites yet</p>
          <p className="text-sm text-muted-foreground">Add the buildings or project sites you buy for.</p>
          {canEdit && <Button className="mt-4" onClick={() => setSiteForm(newSite())}>Add your first site</Button>}
        </CardContent></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {sites.data!.map((s) => {
            const b = (blds.data ?? []).filter((x) => x.site_id === s.id);
            return (
              <Card key={s.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                  <div className="min-w-0">
                    <CardTitle className="text-lg">{s.name}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      {label(SITE_TYPES, s.site_type)}{s.client_name ? ` · for ${s.client_name}` : ''}{s.city ? ` · ${s.city}` : ''}{s.pincode ? ` ${s.pincode}` : ''}
                    </p>
                  </div>
                  {canEdit && (
                    <Button size="icon" variant="ghost" aria-label={`Edit ${s.name}`}
                      onClick={() => setSiteForm({ id: s.id, name: s.name, site_type: s.site_type, client_name: s.client_name ?? '', address: s.address ?? '', city: s.city ?? '', pincode: s.pincode ?? '' })}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                </CardHeader>
                <CardContent className="space-y-2">
                  {b.length === 0 && <p className="text-sm text-muted-foreground">No buildings added.</p>}
                  {b.map((x) => (
                    <div key={x.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium">{x.name}</span>
                        <span className="text-muted-foreground"> · {label(BLD_TYPES, x.building_type)}
                          {x.floors != null ? ` · ${x.floors} floors` : ''}{x.units != null ? ` · ${x.units} units` : ''}
                          {x.area_sqft != null ? ` · ${Number(x.area_sqft).toLocaleString('en-IN')} sq ft` : ''}</span>
                      </span>
                      {canEdit && (
                        <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Edit ${x.name}`}
                          onClick={() => setBldForm({ id: x.id, site_id: x.site_id, name: x.name, building_type: x.building_type, floors: x.floors?.toString() ?? '', units: x.units?.toString() ?? '', area_sqft: x.area_sqft?.toString() ?? '' })}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  ))}
                  {canEdit && (
                    <Button size="sm" variant="outline" onClick={() => setBldForm({ site_id: s.id, name: '', building_type: 'commercial', floors: '', units: '', area_sqft: '' })}>
                      <Plus className="mr-1 h-4 w-4" />Add building
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={!!siteForm} onOpenChange={(o) => !o && setSiteForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{siteForm?.id ? 'Edit site' : 'Add site'}</DialogTitle></DialogHeader>
          {siteForm && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Label htmlFor="s-name">Name</Label>
                <Input id="s-name" autoFocus value={siteForm.name} onChange={(e) => setSiteForm({ ...siteForm, name: e.target.value })} /></div>
              <div><Label htmlFor="s-type">Type</Label>
                <Select value={siteForm.site_type} onValueChange={(v) => setSiteForm({ ...siteForm, site_type: v })}>
                  <SelectTrigger id="s-type"><SelectValue /></SelectTrigger>
                  <SelectContent>{SITE_TYPES.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select></div>
              <div><Label htmlFor="s-client">Client</Label>
                <Input id="s-client" value={siteForm.client_name} onChange={(e) => setSiteForm({ ...siteForm, client_name: e.target.value })} placeholder="optional" /></div>
              <div className="sm:col-span-2"><Label htmlFor="s-addr">Address</Label>
                <Input id="s-addr" value={siteForm.address} onChange={(e) => setSiteForm({ ...siteForm, address: e.target.value })} /></div>
              <div><Label htmlFor="s-city">City</Label>
                <Input id="s-city" value={siteForm.city} onChange={(e) => setSiteForm({ ...siteForm, city: e.target.value })} /></div>
              <div><Label htmlFor="s-pin">PIN code</Label>
                <Input id="s-pin" inputMode="numeric" maxLength={6} value={siteForm.pincode} onChange={(e) => setSiteForm({ ...siteForm, pincode: e.target.value.replace(/\D/g, '') })} /></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setSiteForm(null)}>Cancel</Button><Button onClick={saveSite}>Save site</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!bldForm} onOpenChange={(o) => !o && setBldForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{bldForm?.id ? 'Edit building' : 'Add building'}</DialogTitle></DialogHeader>
          {bldForm && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Label htmlFor="b-name">Name</Label>
                <Input id="b-name" autoFocus value={bldForm.name} onChange={(e) => setBldForm({ ...bldForm, name: e.target.value })} placeholder="e.g. Tower A" /></div>
              <div><Label htmlFor="b-type">Type</Label>
                <Select value={bldForm.building_type} onValueChange={(v) => setBldForm({ ...bldForm, building_type: v })}>
                  <SelectTrigger id="b-type"><SelectValue /></SelectTrigger>
                  <SelectContent>{BLD_TYPES.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select></div>
              <div><Label htmlFor="b-floors">Floors</Label>
                <Input id="b-floors" inputMode="numeric" value={bldForm.floors} onChange={(e) => setBldForm({ ...bldForm, floors: e.target.value.replace(/\D/g, '') })} /></div>
              <div><Label htmlFor="b-units">Units / apartments</Label>
                <Input id="b-units" inputMode="numeric" value={bldForm.units} onChange={(e) => setBldForm({ ...bldForm, units: e.target.value.replace(/\D/g, '') })} /></div>
              <div><Label htmlFor="b-area">Area (sq ft)</Label>
                <Input id="b-area" inputMode="numeric" value={bldForm.area_sqft} onChange={(e) => setBldForm({ ...bldForm, area_sqft: e.target.value.replace(/[^\d.]/g, '') })} /></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setBldForm(null)}>Cancel</Button><Button onClick={saveBld}>Save building</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SitesPage;
