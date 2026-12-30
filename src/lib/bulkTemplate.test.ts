import { describe, it, expect } from 'vitest';
import { buildColumns, parseGrid, specValue } from './bulkTemplate';
import type { SpecDef } from '@/components/catalog/SpecFields';

const spec = (o: Partial<SpecDef>): SpecDef => ({ attribute_id: o.code!, code: 'x', label: 'X', data_type: 'text', unit: null, allowed_values: null, is_required: false, sort_order: 0, ...o });
const specs = [
  spec({ code: 'ply_grade', label: 'Grade', data_type: 'enum', allowed_values: ['MR', 'BWP'], is_required: true }),
  spec({ code: 'thickness_mm', label: 'Thickness', data_type: 'number', unit: 'mm', is_required: true }),
  spec({ code: 'termite', label: 'Termite proof', data_type: 'boolean' }),
  spec({ code: 'finish', label: 'Finish', data_type: 'multi_enum', allowed_values: ['Matt', 'Gloss'] }),
];

describe('bulk template', () => {
  it('converts cell values', () => {
    expect(specValue(specs[0], 'bwp')).toEqual(['BWP', null]);
    expect(specValue(specs[0], 'Plastic')[1]).toMatch(/one of/);
    expect(specValue(specs[1], '18 mm')).toEqual(['18', null]);
    expect(specValue(specs[2], 'Y')).toEqual([true, null]);
    expect(specValue(specs[3], 'matt; gloss')).toEqual([['Matt', 'Gloss'], null]);
  });

  it('reads a filled sheet by header, skipping blank lines', () => {
    const cols = buildColumns(specs);
    const header = cols.map((c) => c.header);
    const row = (vals: Record<string, unknown>) => cols.map((c) => vals[c.key] ?? '');
    const grid = [
      header.map((h) => h.toUpperCase()),
      row({ name: 'BWP Ply 18mm', price: '₹2,450', 'spec:ply_grade': 'bwp', 'spec:thickness_mm': 18, image_urls: 'https://a/x.jpg, http://b' }),
      row({}),
      row({ name: 'Bad', 'spec:termite': 'maybe' }),
    ];
    const { rows, missingHeaders } = parseGrid(grid, cols);
    expect(missingHeaders).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0].payload).toMatchObject({ name: 'BWP Ply 18mm', price: '2450', image_urls: ['https://a/x.jpg'], specs: { ply_grade: 'BWP', thickness_mm: '18' } });
    expect(rows[1].sheetRow).toBe(4);
    expect(rows[1].localProblems[0]).toMatch(/Yes or No/);
  });

  it('reports a sheet from another category', () => {
    expect(parseGrid([['Product name *', 'Price (₹, excl. GST) *']], buildColumns(specs)).missingHeaders).toEqual(['Grade *', 'Thickness (mm) *']);
  });
});
