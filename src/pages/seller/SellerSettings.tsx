import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/hooks/useWorkspace';
import { usePageMeta } from '@/hooks/usePageMeta';
import { TREDS_PLATFORMS, errMsg } from '@/components/credit/creditShared';

interface Kyc {
  udyam_number: string | null; msme_category: string | null; accepts_credit_terms: boolean;
  max_credit_days: number | null; treds_platforms: string[]; gstin: string | null; gst_verified: boolean; bank_verified: boolean;
}

/** Seller settings: MSME (Udyam) details and whether the seller sells on credit terms / via TReDS. */
const SellerSettings: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  usePageMeta({ title: 'Settings — seller', noindex: true });
  const company = user?.id;

  const kyc = useQuery({
    enabled: !!company,
    queryKey: ['seller-credit-kyc', company],
    queryFn: async (): Promise<Kyc> => {
      const { data, error } = await db.rpc('seller_credit_kyc', { p_company: company });
      if (error) throw error;
      return data;
    },
  });

  const [udyam, setUdyam] = useState('');
  const [cat, setCat] = useState('');
  const [accepts, setAccepts] = useState(false);
  const [days, setDays] = useState('');
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const k = kyc.data; if (!k) return;
    setUdyam(k.udyam_number ?? ''); setCat(k.msme_category ?? ''); setAccepts(!!k.accepts_credit_terms);
    setDays(k.max_credit_days ? String(k.max_credit_days) : ''); setPlatforms(k.treds_platforms ?? []);
  }, [kyc.data]);

  const save = async () => {
    setSaving(true);
    const { error } = await db.rpc('set_seller_credit_kyc', {
      p_company: company, p_udyam: udyam, p_category: cat, p_accepts: accepts,
      p_max_days: accepts ? Number(days) || null : null, p_platforms: platforms,
    });
    setSaving(false);
    if (error) return toast({ title: 'Not saved', description: errMsg(error), variant: 'destructive' });
    toast({ title: 'Saved', description: 'Your MSME and credit-terms details are updated.' });
    qc.invalidateQueries({ queryKey: ['seller-credit-kyc', company] });
  };

  const msme = ['micro', 'small', 'medium'].includes(cat);
  const k = kyc.data;

  return (
    <div className="container-wide max-w-3xl py-8">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>MSME and credit terms</CardTitle>
          <CardDescription>
            Approved buyers can order on credit (for example net 30 days). If you are an MSME and the buyer is on TReDS,
            you can get paid early by discounting the accepted invoice.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {kyc.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : kyc.error ? (
            <p className="text-sm text-destructive">{errMsg(kyc.error)}</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant={k?.gstin ? 'secondary' : 'outline'}>GSTIN {k?.gstin ? (k.gst_verified ? 'verified' : 'added') : 'missing'}</Badge>
                <Badge variant={k?.bank_verified ? 'secondary' : 'outline'}>Bank {k?.bank_verified ? 'verified' : 'not verified'}</Badge>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="udyam">Udyam registration number</Label>
                  <Input id="udyam" placeholder="UDYAM-KR-03-0012345" value={udyam} onChange={(e) => setUdyam(e.target.value.toUpperCase())} />
                </div>
                <div>
                  <Label>MSME category</Label>
                  <Select value={cat} onValueChange={setCat}>
                    <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="micro">Micro</SelectItem>
                      <SelectItem value="small">Small</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="not_msme">Not an MSME</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex items-center justify-between rounded-md border p-4">
                <div>
                  <p className="font-medium">Sell on credit terms</p>
                  <p className="text-sm text-muted-foreground">Only to buyers we have approved for credit.</p>
                </div>
                <Switch checked={accepts} onCheckedChange={setAccepts} aria-label="Sell on credit terms" />
              </div>
              {accepts && (
                <div className="max-w-xs">
                  <Label htmlFor="days">Longest credit period you accept (days)</Label>
                  <Input id="days" type="number" min={1} max={180} value={days} onChange={(e) => setDays(e.target.value)} />
                </div>
              )}
              {msme && (
                <div>
                  <Label>TReDS platforms you are registered on</Label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {TREDS_PLATFORMS.map((p) => {
                      const on = platforms.includes(p);
                      return (
                        <Button key={p} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on}
                          onClick={() => setPlatforms(on ? platforms.filter((x) => x !== p) : [...platforms, p])}>{p}</Button>
                      );
                    })}
                  </div>
                </div>
              )}
              <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default SellerSettings;
