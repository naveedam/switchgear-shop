import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, HardHat, Sofa, Wrench, Factory, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useVerticals } from '@/hooks/useCatalogTaxonomy';
import { db, useWorkspace } from '@/hooks/useWorkspace';
import { cn } from '@/lib/utils';

type OrgType = 'developer' | 'fm' | 'contractor' | 'interior' | 'buyer';

const TYPES: { key: OrgType; title: string; text: string; icon: React.ReactNode; segments: [string, string][]; trades: string[]; firstStep: 'project' | 'site' | null }[] = [
  { key: 'developer', title: 'Real estate developer', text: 'You build and sell or lease projects, and buy for many sites.',
    icon: <Building2 className="h-6 w-6" />, firstStep: 'project', trades: ['electrical', 'cables', 'mep', 'finishes', 'doors-windows-glass', 'kitchen-bath'],
    segments: [['residential_developer', 'Residential'], ['commercial_developer', 'Commercial / office'], ['mixed_use_developer', 'Mixed use'], ['industrial_developer', 'Industrial / warehousing']] },
  { key: 'fm', title: 'Facility management', text: 'You run buildings for clients and buy maintenance supplies every month.',
    icon: <Wrench className="h-6 w-6" />, firstStep: 'site', trades: ['facilities', 'electrical', 'mep', 'home'],
    segments: [['integrated_fm', 'Integrated FM'], ['technical_fm', 'Technical / MEP maintenance'], ['soft_services', 'Housekeeping & soft services'], ['property_management', 'Property management / RWA']] },
  { key: 'contractor', title: 'Contractor or panel builder', text: 'You execute electrical, MEP or civil work and buy against BOQs.',
    icon: <HardHat className="h-6 w-6" />, firstStep: 'project', trades: ['electrical', 'automation', 'cables', 'mep'],
    segments: [['electrical_contractor', 'Electrical contractor'], ['panel_builder', 'Panel builder'], ['mep_contractor', 'MEP contractor'], ['civil_contractor', 'Civil contractor']] },
  { key: 'interior', title: 'Interiors & fit-out', text: 'You design or build interiors and buy boards, finishes and hardware.',
    icon: <Sofa className="h-6 w-6" />, firstStep: 'project', trades: ['interiors', 'finishes', 'doors-windows-glass', 'kitchen-bath', 'electrical'],
    segments: [['interior_designer', 'Interior designer'], ['fitout_contractor', 'Fit-out contractor'], ['modular_manufacturer', 'Modular furniture / kitchens']] },
  { key: 'buyer', title: 'Plant or other business', text: 'You buy for your own factory, office or premises.',
    icon: <Factory className="h-6 w-6" />, firstStep: null, trades: ['electrical', 'automation', 'facilities'],
    segments: [['manufacturing_plant', 'Manufacturing plant'], ['commercial_occupier', 'Office / commercial occupier'], ['institution', 'Hospital / school / institution'], ['other_business', 'Other']] },
];

const TEAM_SIZES = ['1–10', '11–50', '51–200', '200+'];
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const OnboardingPage: React.FC = () => {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { org, can, isLoading } = useWorkspace();
  const { data: verticals = [] } = useVerticals();

  const [step, setStep] = useState(1);
  const [type, setType] = useState<OrgType | null>(null);
  const [d, setD] = useState({ name: '', segment: '', gstin: '', phone: '', city: 'Bengaluru', website: '', team_size: '', trades: [] as string[] });
  const [first, setFirst] = useState({ name: '', client: '', pincode: '' });
  const [busy, setBusy] = useState(false);

  const t = TYPES.find((x) => x.key === type);

  useEffect(() => {
    if (!org) return;
    setD((p) => ({ ...p, name: p.name || (org.name !== 'New User' && org.name !== 'Unnamed' ? org.name : ''), gstin: p.gstin || org.gstin || '' }));
    if (org.onboarding_completed_at && ['developer', 'fm', 'contractor', 'interior', 'buyer'].includes(org.org_type) && !type) {
      setType(org.org_type as OrgType);
    }
  }, [org]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickType = (k: OrgType) => {
    const def = TYPES.find((x) => x.key === k)!;
    setType(k);
    setD((p) => ({ ...p, segment: '', trades: p.trades.length ? p.trades : def.trades }));
    setStep(2);
  };

  if (isLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (!org) return <div className="container-wide py-10">Sign in to set up your company.</div>;
  if (org.org_type === 'supplier') {
    return (
      <div className="container-wide py-10">
        <h1 className="text-2xl font-semibold">This is a supplier account</h1>
        <p className="mt-2 text-muted-foreground">Manage your store from the seller dashboard.</p>
        <Button className="mt-4" onClick={() => navigate('/seller')}>Go to seller dashboard</Button>
      </div>
    );
  }
  if (!can('org.manage')) {
    return <div className="container-wide py-10">Only your company’s owner or an administrator can change the company profile.</div>;
  }

  const gstinOk = !d.gstin || GSTIN_RE.test(d.gstin.toUpperCase());

  const finish = async (withFirst: boolean) => {
    if (!type) return;
    setBusy(true);
    const { error } = await db.rpc('complete_onboarding', {
      p_org: org.organisation_id, p_type: type,
      p_details: { ...d, gstin: d.gstin.toUpperCase() },
    });
    if (error) { setBusy(false); toast({ title: 'Couldn’t save', description: error.message, variant: 'destructive' }); return; }

    if (withFirst && first.name.trim() && t?.firstStep) {
      const res = t.firstStep === 'site'
        ? await db.from('sites').insert({
            organisation_id: org.organisation_id, name: first.name.trim(), site_type: 'managed_building',
            client_name: first.client.trim() || null, city: d.city || null, pincode: first.pincode.trim() || null,
          })
        : await db.from('projects').insert({
            name: first.name.trim(), buyer_id: user?.id, organisation_id: org.organisation_id,
          });
      if (res.error) toast({ title: `Company saved, but the first ${t.firstStep} wasn’t`, description: res.error.message, variant: 'destructive' });
    }
    setBusy(false);
    await qc.invalidateQueries({ queryKey: ['workspace-orgs'] });
    toast({ title: 'All set', description: `${d.name || org.name} is ready.` });
    navigate('/workspace', { replace: true });
  };

  const Steps = () => (
    <ol className="mb-8 flex items-center gap-2 text-sm" aria-label="Progress">
      {['Company type', 'Details', t?.firstStep === 'site' ? 'First site' : t?.firstStep === 'project' ? 'First project' : 'Done'].map((label, i) => (
        <li key={label} className="flex items-center gap-2">
          <span className={cn('flex h-6 w-6 items-center justify-center rounded-full border text-xs',
            step > i + 1 ? 'border-primary bg-primary text-primary-foreground' : step === i + 1 ? 'border-primary text-primary' : 'text-muted-foreground')}
            aria-current={step === i + 1 ? 'step' : undefined}>
            {step > i + 1 ? <Check className="h-3.5 w-3.5" /> : i + 1}
          </span>
          <span className={cn(step === i + 1 ? 'font-medium' : 'text-muted-foreground', 'hidden sm:inline')}>{label}</span>
          {i < 2 && <span className="mx-1 h-px w-6 bg-border" />}
        </li>
      ))}
    </ol>
  );

  return (
    <div className="container-wide max-w-4xl py-8 md:py-12">
      <Steps />

      {step === 1 && (
        <section>
          <h1 className="text-2xl font-semibold md:text-3xl">What does your company do?</h1>
          <p className="mt-1 text-muted-foreground">We’ll set up your workspace around how you buy.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {TYPES.map((x) => (
              <button key={x.key} type="button" onClick={() => pickType(x.key)}
                className={cn('flex gap-4 rounded-lg border bg-card p-5 text-left transition-colors hover:border-primary focus-visible:border-primary',
                  type === x.key && 'border-primary ring-1 ring-primary')}>
                <span className="mt-0.5 text-primary">{x.icon}</span>
                <span>
                  <span className="block font-semibold">{x.title}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{x.text}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {step === 2 && t && (
        <section>
          <h1 className="text-2xl font-semibold md:text-3xl">About your company</h1>
          <Card className="mt-6">
            <CardContent className="grid gap-5 pt-6 md:grid-cols-2">
              <div className="md:col-span-2">
                <Label htmlFor="ob-name">Company name</Label>
                <Input id="ob-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} required />
              </div>
              <div>
                <Label htmlFor="ob-seg">Type of {t.key === 'buyer' ? 'business' : t.title.toLowerCase()}</Label>
                <Select value={d.segment} onValueChange={(v) => setD({ ...d, segment: v })}>
                  <SelectTrigger id="ob-seg"><SelectValue placeholder="Choose one" /></SelectTrigger>
                  <SelectContent>{t.segments.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="ob-team">Team size</Label>
                <Select value={d.team_size} onValueChange={(v) => setD({ ...d, team_size: v })}>
                  <SelectTrigger id="ob-team"><SelectValue placeholder="Choose one" /></SelectTrigger>
                  <SelectContent>{TEAM_SIZES.map((s) => <SelectItem key={s} value={s}>{s} people</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="ob-gst">GSTIN <span className="font-normal text-muted-foreground">(for GST invoices)</span></Label>
                <Input id="ob-gst" value={d.gstin} onChange={(e) => setD({ ...d, gstin: e.target.value.toUpperCase() })}
                  aria-invalid={!gstinOk} maxLength={15} placeholder="29ABCDE1234F1Z5" />
                {!gstinOk && <p className="mt-1 text-xs text-destructive">That doesn’t look like a 15-character GSTIN.</p>}
              </div>
              <div>
                <Label htmlFor="ob-phone">Phone</Label>
                <Input id="ob-phone" type="tel" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="ob-city">City</Label>
                <Input id="ob-city" value={d.city} onChange={(e) => setD({ ...d, city: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="ob-web">Website</Label>
                <Input id="ob-web" value={d.website} onChange={(e) => setD({ ...d, website: e.target.value })} placeholder="optional" />
              </div>
              <fieldset className="md:col-span-2">
                <legend className="text-sm font-medium">What do you buy?</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {verticals.map((v) => {
                    const on = d.trades.includes(v.code);
                    return (
                      <button key={v.code} type="button" aria-pressed={on}
                        onClick={() => setD({ ...d, trades: on ? d.trades.filter((x) => x !== v.code) : [...d.trades, v.code] })}
                        className={cn('rounded-full border px-3 py-1.5 text-sm', on ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary')}>
                        {v.name}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </CardContent>
          </Card>
          <div className="mt-6 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(1)}>Back</Button>
            <Button disabled={!d.name.trim() || !gstinOk || busy}
              onClick={() => (t.firstStep ? setStep(3) : finish(false))}>
              {t.firstStep ? 'Continue' : busy ? 'Saving…' : 'Finish'}
            </Button>
          </div>
        </section>
      )}

      {step === 3 && t?.firstStep && (
        <section>
          <h1 className="text-2xl font-semibold md:text-3xl">
            {t.firstStep === 'site' ? 'Add the first building you manage' : 'Add your first project'}
          </h1>
          <p className="mt-1 text-muted-foreground">
            {t.firstStep === 'site'
              ? 'Each site gets its own budgets, approved suppliers and orders. You can add more later.'
              : 'Projects hold your drawings, BOQs, RFQs and orders. You can add more later.'}
          </p>
          <Card className="mt-6">
            <CardContent className="grid gap-5 pt-6 md:grid-cols-2">
              <div className="md:col-span-2">
                <Label htmlFor="ob-first">{t.firstStep === 'site' ? 'Site or building name' : 'Project name'}</Label>
                <Input id="ob-first" value={first.name} onChange={(e) => setFirst({ ...first, name: e.target.value })}
                  placeholder={t.firstStep === 'site' ? 'e.g. Embassy Tech Village, Block 4' : 'e.g. Tower B electrical works'} />
              </div>
              {t.firstStep === 'site' && (
                <>
                  <div>
                    <Label htmlFor="ob-client">Client</Label>
                    <Input id="ob-client" value={first.client} onChange={(e) => setFirst({ ...first, client: e.target.value })} placeholder="Who owns the building" />
                  </div>
                  <div>
                    <Label htmlFor="ob-pin">PIN code</Label>
                    <Input id="ob-pin" inputMode="numeric" maxLength={6} value={first.pincode}
                      onChange={(e) => setFirst({ ...first, pincode: e.target.value.replace(/\D/g, '') })} />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
          <div className="mt-6 flex flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep(2)}>Back</Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={() => finish(false)}>Skip for now</Button>
              <Button disabled={busy || !first.name.trim() || (first.pincode !== '' && !/^[1-9]\d{5}$/.test(first.pincode))}
                onClick={() => finish(true)}>{busy ? 'Saving…' : 'Finish'}</Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default OnboardingPage;
