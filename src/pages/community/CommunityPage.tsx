import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, ShoppingCart, ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { usePageMeta } from '@/hooks/usePageMeta';
import { db } from '@/hooks/useWorkspace';
import { CommunityGroupDeals } from '@/components/community/GroupDeals';

interface Community {
  id: string; name: string; description: string | null; city: string | null; join_mode: 'open' | 'code' | 'approval';
  run_by: string; buildings: { id: string; name: string }[]; my_status: string | null;
}

const CommunityPage: React.FC = () => {
  const { slug = '' } = useParams();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const qc = useQueryClient();
  const [f, setF] = useState({ building: '', unit: '', phone: '', code: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const c = useQuery({
    enabled: !authLoading,
    queryKey: ['community', slug, isAuthenticated],
    queryFn: async (): Promise<Community | null> => {
      const { data, error } = await db.rpc('community_public', { p_slug: slug });
      if (error) throw error;
      return data ?? null;
    },
  });
  usePageMeta({ title: c.data ? `${c.data.name} — residents’ store` : 'Community store', noindex: true });

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { error } = await db.rpc('join_community', {
      p_slug: slug, p_code: f.code || null, p_building: f.building || null, p_unit: f.unit, p_phone: f.phone || null,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    qc.invalidateQueries({ queryKey: ['community', slug] });
    qc.invalidateQueries({ queryKey: ['workspace-orgs'] });
  };

  if (c.isLoading || authLoading) return <div className="container-wide py-10 text-muted-foreground">Loading…</div>;
  if (!c.data) {
    return (
      <div className="container-wide py-16">
        <h1 className="text-2xl font-semibold">We couldn’t find that community</h1>
        <p className="mt-2 text-muted-foreground">Check the link with your building management.</p>
      </div>
    );
  }
  const com = c.data;
  const next = encodeURIComponent(`/communities/${slug}`);

  return (
    <div>
      <section className="bg-primary text-primary-foreground">
        <div className="container-wide py-10 md:py-14">
          <p className="text-sm text-primary-foreground/70">Residents’ store · run by {com.run_by}</p>
          <h1 className="mt-1 text-3xl font-semibold md:text-4xl">{com.name}</h1>
          {com.description && <p className="mt-3 max-w-2xl text-primary-foreground/80">{com.description}</p>}
        </div>
      </section>

      <div className="container-wide grid gap-6 py-8 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <h2 className="text-xl font-semibold">What you can do here</h2>
          <ul className="space-y-3 text-sm">
            <li className="flex gap-3"><CheckCircle2 className="h-5 w-5 shrink-0 text-verified" />Buy lighting, switches, fans, fittings and home upgrades from verified suppliers, with GST invoices.</li>
            <li className="flex gap-3"><CheckCircle2 className="h-5 w-5 shrink-0 text-verified" />Delivery to your flat, with installation where the product needs it.</li>
            <li className="flex gap-3"><CheckCircle2 className="h-5 w-5 shrink-0 text-verified" />Resident prices and offers negotiated by your building management, as they’re added.</li>
          </ul>
        </div>

        <Card>
          {com.my_status === 'active' ? (
            <>
              <CardHeader><CardTitle className="text-lg">You’re in</CardTitle><CardDescription>Your flat is linked to {com.name}.</CardDescription></CardHeader>
              <CardContent className="flex flex-col gap-2">
                <Button asChild><Link to="/products"><ShoppingCart className="mr-2 h-4 w-4" />Start shopping</Link></Button>
                <Button asChild variant="outline"><Link to="/orders"><ClipboardList className="mr-2 h-4 w-4" />My orders</Link></Button>
              </CardContent>
            </>
          ) : com.my_status === 'pending' ? (
            <>
              <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><Clock className="h-5 w-5" />Waiting for approval</CardTitle>
                <CardDescription>{com.run_by} will confirm your flat. You can already browse products meanwhile.</CardDescription></CardHeader>
              <CardContent><Button asChild variant="outline"><Link to="/products">Browse products</Link></Button></CardContent>
            </>
          ) : !isAuthenticated ? (
            <>
              <CardHeader><CardTitle className="text-lg">Join as a resident</CardTitle><CardDescription>Create an account or sign in, then link your flat.</CardDescription></CardHeader>
              <CardContent className="flex gap-2">
                <Button asChild className="flex-1"><Link to={`/register?next=${next}`}>Create account</Link></Button>
                <Button asChild variant="outline" className="flex-1"><Link to={`/login?next=${next}`}>Sign in</Link></Button>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader>
                <CardTitle className="text-lg">Link your flat</CardTitle>
                <CardDescription>
                  {com.join_mode === 'approval' ? 'Building management will confirm it.' : com.join_mode === 'code' ? 'Use the joining code from your building management.' : 'You’ll be in straight away.'}
                  {com.my_status === 'rejected' && ' Your earlier request wasn’t approved. Check the details and try again.'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={join} className="space-y-4">
                  {com.buildings.length > 0 && (
                    <div><Label htmlFor="cm-b">Building</Label>
                      <Select value={f.building} onValueChange={(v) => setF({ ...f, building: v })}>
                        <SelectTrigger id="cm-b"><SelectValue placeholder="Choose your building" /></SelectTrigger>
                        <SelectContent>{com.buildings.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                      </Select></div>
                  )}
                  <div><Label htmlFor="cm-u">Flat / unit number</Label>
                    <Input id="cm-u" required value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="e.g. A-1204" /></div>
                  <div><Label htmlFor="cm-p">Mobile (for delivery)</Label>
                    <Input id="cm-p" type="tel" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
                  {com.join_mode === 'code' && (
                    <div><Label htmlFor="cm-c">Joining code</Label>
                      <Input id="cm-c" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
                  )}
                  {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
                  <Button type="submit" className="w-full" disabled={busy || (com.buildings.length > 0 && !f.building)}>
                    {busy ? 'Linking…' : 'Link my flat'}
                  </Button>
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </div>
      {com.my_status === 'active' && <div className="mt-10"><CommunityGroupDeals communityId={com.id} /></div>}
    </div>
  );
};

export default CommunityPage;
