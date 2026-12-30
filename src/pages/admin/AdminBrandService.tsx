import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';

interface Brand { id: string; name: string; service_phone: string | null; service_email: string | null; service_url: string | null; service_hours: string | null; service_note: string | null }
const FIELDS: [keyof Brand, string, string][] = [
  ['service_phone', 'Service helpline', 'e.g. 1800 419 4272'], ['service_email', 'Service email', ''],
  ['service_url', 'Service / complaint page', 'https://…'], ['service_hours', 'Hours', 'e.g. Mon–Sat, 9am–6pm'],
];

const AdminBrandService: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Brand | null>(null);
  const brands = useQuery({ queryKey: ['brand-service'], queryFn: async (): Promise<Brand[]> => {
    const { data, error } = await db.from('brands').select('id, name, service_phone, service_email, service_url, service_hours, service_note').order('name');
    if (error) throw error; return data ?? [];
  } });
  const rows = useMemo(() => (brands.data ?? []).filter((b) => b.name.toLowerCase().includes(q.toLowerCase())), [brands.data, q]);
  const done = (brands.data ?? []).filter((b) => b.service_phone || b.service_url).length;

  const save = async () => {
    if (!edit) return;
    const { error } = await db.rpc('admin_set_brand_service', { p_brand: edit.id, p: edit });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: 'Saved', description: edit.name });
    setEdit(null);
    qc.invalidateQueries({ queryKey: ['brand-service'] });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Brand service contacts</h1>
        <p className="text-muted-foreground">Buyers see these when they ask for warranty service, so they can go straight to the brand. {done} of {brands.data?.length ?? 0} brands filled in.</p>
      </div>
      <div className="relative max-w-xs">
        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <Input className="pl-8" placeholder="Search brands" aria-label="Search brands" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Card><CardContent className="divide-y p-0">
        {rows.map((b) => (
          <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <div>
              <p className="font-medium">{b.name}</p>
              <p className="text-muted-foreground">{[b.service_phone, b.service_email, b.service_url].filter(Boolean).join(' · ') || 'No service contact yet'}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEdit({ ...b })}>Edit</Button>
          </div>
        ))}
      </CardContent></Card>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{edit?.name} — service contact</DialogTitle><DialogDescription>Use the brand’s official customer-care details.</DialogDescription></DialogHeader>
          {edit && (
            <div className="grid gap-4 sm:grid-cols-2">
              {FIELDS.map(([k, label, ph]) => (
                <div key={k} className="space-y-1.5"><Label htmlFor={`bs-${k}`}>{label}</Label>
                  <Input id={`bs-${k}`} placeholder={ph} value={(edit[k] as string) ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></div>
              ))}
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="bs-note">What to have ready</Label>
                <Textarea id="bs-note" rows={2} placeholder="e.g. Serial number, invoice and a photo of the rating plate" value={edit.service_note ?? ''} onChange={(e) => setEdit({ ...edit, service_note: e.target.value })} /></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={save}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminBrandService;
