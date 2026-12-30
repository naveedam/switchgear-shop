/** Column layout and value parsing for the per-category bulk upload sheet. */
import type { SpecDef } from '@/components/catalog/SpecFields';

export interface Column {
  key: string;            // product field name, or `spec:<code>`
  header: string;         // what the supplier sees in row 1
  required: boolean;
  hint: string;
  spec?: SpecDef;
}

const BASE: { key: string; label: string; required: boolean; hint: string }[] = [
  { key: 'name', label: 'Product name', required: true, hint: '3 to 200 characters' },
  { key: 'brand_name', label: 'Brand', required: false, hint: 'e.g. Century' },
  { key: 'model_number', label: 'Model / SKU', required: false, hint: 'Used to spot duplicates' },
  { key: 'price', label: 'Price (₹, excl. GST)', required: true, hint: 'Your selling price per unit' },
  { key: 'gst_rate', label: 'GST %', required: false, hint: '0, 3, 5, 12, 18 or 28' },
  { key: 'hsn_code', label: 'HSN code', required: false, hint: '4 to 8 digits' },
  { key: 'stock_quantity', label: 'Stock', required: false, hint: 'Whole number' },
  { key: 'min_order_quantity', label: 'Minimum order', required: false, hint: 'Default 1' },
  { key: 'lead_time_days', label: 'Lead time (days)', required: false, hint: '0 to 365' },
  { key: 'dispatch_city', label: 'Dispatch city', required: false, hint: 'e.g. Bengaluru' },
  { key: 'description', label: 'Description', required: false, hint: 'Optional' },
  { key: 'image_urls', label: 'Image links', required: false, hint: 'https:// links, separated by commas' },
];

const specHint = (s: SpecDef) => {
  switch (s.data_type) {
    case 'number': return s.unit ? `Number, in ${s.unit}` : 'Number';
    case 'boolean': return 'Yes or No';
    case 'enum': return s.allowed_values?.length ? `One of: ${s.allowed_values.join(', ')}` : 'Text';
    case 'multi_enum': return s.allowed_values?.length ? `Any of: ${s.allowed_values.join(', ')} (comma separated)` : 'Comma separated';
    case 'text_list': return 'Comma separated';
    default: return 'Text';
  }
};

export const headerFor = (label: string, required: boolean, unit?: string | null) =>
  `${label}${unit ? ` (${unit})` : ''}${required ? ' *' : ''}`;

export function buildColumns(specs: SpecDef[]): Column[] {
  const base = BASE.map((b) => ({ key: b.key, header: headerFor(b.label, b.required), required: b.required, hint: b.hint }));
  const sorted = [...specs].sort((a, b) => Number(b.is_required) - Number(a.is_required) || a.sort_order - b.sort_order || a.label.localeCompare(b.label));
  return [...base, ...sorted.map((s) => ({
    key: `spec:${s.code}`, header: headerFor(s.label, s.is_required, s.unit), required: s.is_required, hint: specHint(s), spec: s,
  }))];
}

/** Header text → normalised key used for matching (ignores case, the * marker and spacing). */
export const norm = (h: unknown) => String(h ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

export interface ParsedRow { sheetRow: number; payload: Record<string, unknown>; name: string; localProblems: string[] }

const split = (v: string) => v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : String(v).trim());

/** Converts one cell to the JSON value the server expects for a spec. Returns [value, problem]. */
export function specValue(s: SpecDef, raw: string): [unknown, string | null] {
  if (raw === '') return [null, null];
  const allowed = s.allowed_values ?? [];
  const pick = (x: string) => allowed.find((a) => a.toLowerCase() === x.toLowerCase());
  switch (s.data_type) {
    case 'boolean': {
      const t = raw.toLowerCase();
      if (['yes', 'y', 'true', '1'].includes(t)) return [true, null];
      if (['no', 'n', 'false', '0'].includes(t)) return [false, null];
      return [null, `${s.label} must be Yes or No`];
    }
    case 'number': {
      const n = raw.replace(/,/g, '').replace(new RegExp(`\\s*${(s.unit ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '').trim();
      return /^-?\d+(\.\d+)?$/.test(n) ? [n, null] : [null, `${s.label} must be a number`];
    }
    case 'enum': {
      if (!allowed.length) return [raw, null];
      const m = pick(raw);
      return m ? [m, null] : [null, `${s.label} must be one of: ${allowed.join(', ')}`];
    }
    case 'multi_enum': {
      const parts = split(raw);
      if (!allowed.length) return [parts, null];
      const bad = parts.filter((p) => !pick(p));
      return bad.length ? [null, `${s.label}: “${bad.join(', ')}” isn't allowed`] : [parts.map((p) => pick(p)!), null];
    }
    case 'text_list': return [split(raw), null];
    default: return [raw, null];
  }
}

/** Reads the sheet grid (row 1 = headers) into upload payloads. */
export function parseGrid(grid: unknown[][], columns: Column[]): { rows: ParsedRow[]; missingHeaders: string[] } {
  const header = (grid[0] ?? []).map(norm);
  const index = new Map<string, number>();
  columns.forEach((c) => { const i = header.indexOf(norm(c.header)); if (i >= 0) index.set(c.key, i); });
  const missingHeaders = columns.filter((c) => c.required && !index.has(c.key)).map((c) => c.header);
  const rows: ParsedRow[] = [];
  grid.slice(1).forEach((line, n) => {
    const get = (k: string) => (index.has(k) ? cell(line[index.get(k)!]) : '');
    if (columns.every((c) => get(c.key) === '')) return;           // blank line
    const payload: Record<string, unknown> = {};
    const specs: Record<string, unknown> = {};
    const localProblems: string[] = [];
    for (const c of columns) {
      const raw = get(c.key);
      if (c.spec) {
        const [v, p] = specValue(c.spec, raw);
        if (p) localProblems.push(p);
        if (v !== null) specs[c.spec.code] = v;
      } else if (c.key === 'image_urls') {
        payload.image_urls = split(raw).filter((u) => /^https:\/\//i.test(u));
      } else if (c.key === 'price' || c.key === 'gst_rate') {
        payload[c.key] = raw.replace(/[₹,%\s]/g, '');
      } else {
        payload[c.key] = raw;
      }
    }
    payload.specs = specs;
    rows.push({ sheetRow: n + 2, payload, name: String(payload.name || ''), localProblems });
  });
  return { rows, missingHeaders };
}

/** Builds the downloadable template workbook. */
export async function downloadTemplate(categoryName: string, specs: SpecDef[]) {
  const XLSX = await import('xlsx');
  const cols = buildColumns(specs);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([cols.map((c) => c.header)]);
  ws['!cols'] = cols.map((c) => ({ wch: Math.max(14, Math.min(40, c.header.length + 2)) }));
  XLSX.utils.book_append_sheet(wb, ws, 'Products');
  const guide = XLSX.utils.aoa_to_sheet([
    [`Bulk upload — ${categoryName}`],
    ['Fill one product per row on the Products sheet. Keep row 1 as it is. Columns marked * are required.'],
    ['Up to 500 products per file. Every product is checked by our team before it goes live.'],
    [],
    ['Column', 'Required', 'What to enter'],
    ...cols.map((c) => [c.header.replace(/ \*$/, ''), c.required ? 'Yes' : '', c.hint]),
  ]);
  guide['!cols'] = [{ wch: 34 }, { wch: 10 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, guide, 'How to fill');
  const safe = categoryName.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  XLSX.writeFile(wb, `bulk-upload-${safe || 'category'}.xlsx`);
}
