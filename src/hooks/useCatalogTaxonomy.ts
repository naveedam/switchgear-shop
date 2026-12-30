/* eslint-disable @typescript-eslint/no-explicit-any -- untyped RPCs until types.ts is regenerated */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { isParentHost, VERTICAL_BRAND } from '@/config/brand';

export interface Vertical {
  id: string;
  code: string;
  name: string;
  brand_name: string | null;
  description: string | null;
  status: 'live' | 'coming_soon' | 'hidden';
  sort_order: number;
}

export interface CategoryNode {
  id: string;
  vertical_id: string;
  vertical_code: string;
  parent_id: string | null;
  name: string;
  slug: string;
  depth: number;
  sort_order: number;
  path: string;
  product_count: number;
  fulfilment_profile: string;
  shop_category: string | null;
  legacy_subcategory_id: string | null;
}

// The new tables are not in the generated types yet; keep the cast in one place.
const db = supabase as unknown as { from: (t: string) => any };

export const useVerticals = () =>
  useQuery({
    queryKey: ['verticals'],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<Vertical[]> => {
      const { data, error } = await db
        .from('verticals')
        .select('id, code, name, brand_name, description, status, sort_order')
        .is('deleted_at', null)
        .neq('status', 'hidden')
        .order('sort_order');
      if (error) throw error;
      return data ?? [];
    },
  });

/** All active categories, optionally for one vertical. */
export const useCategoryTree = (verticalCode?: string) =>
  useQuery({
    queryKey: ['category-tree', verticalCode ?? 'all'],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<CategoryNode[]> => {
      let q = db
        .from('catalog_category_tree')
        .select('id, vertical_id, vertical_code, parent_id, name, slug, depth, sort_order, path, product_count, fulfilment_profile, shop_category, legacy_subcategory_id')
        .eq('status', 'active')
        .order('sort_order');
      if (verticalCode) q = q.eq('vertical_code', verticalCode);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []).map((r: CategoryNode) => ({ ...r, product_count: Number(r.product_count) || 0 }));
    },
  });

/** Link into the existing shop listing for a category, or null if it has no products yet. */
export const shopLinkFor = (n: CategoryNode): string | null => {
  if (n.product_count === 0) return null;
  // Electrical categories keep their established SwitchgearShop pages (and SEO);
  // everything else uses the spec-filtered category page.
  if (!n.shop_category) return `/platform/c/${n.id}`;
  const path = n.legacy_subcategory_id
    ? `/categories/${n.shop_category}?subcategory=${n.legacy_subcategory_id}`
    : `/categories/${n.shop_category}`;
  // On the platform's own domain, electrical lives on SwitchgearShop.
  return isParentHost() ? VERTICAL_BRAND.url + path : path;
};
