import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface SpecDef {
  attribute_id: string;
  code: string;
  label: string;
  data_type: 'text' | 'number' | 'boolean' | 'enum' | 'multi_enum' | 'text_list' | string;
  unit: string | null;
  allowed_values: string[] | null;
  is_required: boolean;
  sort_order: number;
}

export type SpecValues = Record<string, string | number | boolean | string[] | null>;

/** Renders the right input for each specification of a category. */
const SpecFields: React.FC<{ specs: SpecDef[]; values: SpecValues; onChange: (v: SpecValues) => void; errors?: Record<string, string> }> = ({
  specs, values, onChange, errors = {},
}) => {
  const set = (code: string, v: SpecValues[string]) => onChange({ ...values, [code]: v });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {specs.map((s) => {
        const id = `spec-${s.code}`;
        const lbl = (
          <Label htmlFor={id}>
            {s.label}{s.unit ? ` (${s.unit})` : ''}{s.is_required && <span className="text-destructive"> *</span>}
          </Label>
        );
        const v = values[s.code];
        const err = errors[s.code];
        let field: React.ReactNode;
        switch (s.data_type) {
          case 'boolean':
            field = (
              <div className="flex h-10 items-center gap-2">
                <Switch id={id} checked={v === true} onCheckedChange={(on) => set(s.code, on)} />
                <span className="text-sm text-muted-foreground">{v === true ? 'Yes' : 'No'}</span>
              </div>
            );
            break;
          case 'enum':
            field = s.allowed_values?.length ? (
              <Select value={(v as string) ?? ''} onValueChange={(x) => set(s.code, x)}>
                <SelectTrigger id={id} aria-invalid={!!err}><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{s.allowed_values.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
              </Select>
            ) : <Input id={id} value={(v as string) ?? ''} onChange={(e) => set(s.code, e.target.value)} />;
            break;
          case 'multi_enum': {
            const arr = Array.isArray(v) ? v : [];
            field = (
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby={id}>
                {(s.allowed_values ?? []).map((o) => {
                  const on = arr.includes(o);
                  return (
                    <button key={o} type="button" aria-pressed={on}
                      onClick={() => set(s.code, on ? arr.filter((x) => x !== o) : [...arr, o])}
                      className={cn('rounded-full border px-3 py-1 text-sm', on ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary')}>
                      {o}
                    </button>
                  );
                })}
              </div>
            );
            break;
          }
          case 'text_list':
            field = (
              <Input id={id} value={Array.isArray(v) ? v.join(', ') : ''} placeholder="Separate with commas"
                onChange={(e) => set(s.code, e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />
            );
            break;
          case 'number':
            field = <Input id={id} inputMode="decimal" value={(v as string | number) ?? ''} aria-invalid={!!err}
              onChange={(e) => set(s.code, e.target.value.replace(/[^\d.-]/g, ''))} />;
            break;
          default:
            field = <Input id={id} value={(v as string) ?? ''} aria-invalid={!!err} onChange={(e) => set(s.code, e.target.value)} />;
        }
        return (
          <div key={s.code}>
            {lbl}
            <div className="mt-1">{field}</div>
            {err && <p className="mt-1 text-xs text-destructive">{err}</p>}
          </div>
        );
      })}
    </div>
  );
};

/** Client-side check matching the database's validate_specs, for instant feedback. */
export const checkSpecs = (specs: SpecDef[], values: SpecValues): Record<string, string> => {
  const e: Record<string, string> = {};
  specs.forEach((s) => {
    const v = values[s.code];
    const empty = v == null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) { if (s.is_required && s.data_type !== 'boolean') e[s.code] = 'Required'; return; }
    if (s.data_type === 'number' && !/^-?\d+(\.\d+)?$/.test(String(v).trim())) e[s.code] = 'Enter a number';
  });
  return e;
};

/** Drops empty values before sending. */
export const cleanSpecs = (values: SpecValues): SpecValues =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => !(v == null || v === '' || (Array.isArray(v) && v.length === 0))));

export default SpecFields;
