/* eslint-disable @typescript-eslint/no-explicit-any -- RPCs not in generated types yet */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

export const db = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: any }>;
  from: (t: string) => any;
};

export interface WorkspaceOrg {
  organisation_id: string;
  name: string;
  org_type: string;
  role_code: string;
  role_name: string;
  permissions: string[];
  segment: string | null;
  city: string | null;
  gstin: string | null;
  website: string | null;
  team_size: string | null;
  trades: string[];
  onboarding_completed_at: string | null;
}

export const ORG_TYPE_LABEL: Record<string, string> = {
  platform: 'Platform', supplier: 'Supplier', buyer: 'Business buyer', contractor: 'Contractor',
  developer: 'Developer', fm: 'Facility management', interior: 'Interiors & fit-out', resident_household: 'Household',
};

const KEY = 'workspace.org';

/** The signed-in user's organisations with profile fields, and the one they're working in. */
export const useWorkspace = () => {
  const { isAuthenticated } = useAuth();
  const [current, setCurrent] = useState<string | null>(() => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  });

  const orgs = useQuery({
    enabled: isAuthenticated,
    queryKey: ['workspace-orgs'],
    queryFn: async (): Promise<WorkspaceOrg[]> => {
      const { data: mine, error } = await db.rpc('my_organisations');
      if (error) throw error;
      const ids = (mine ?? []).map((m: any) => m.organisation_id);
      if (!ids.length) return [];
      const { data: prof, error: e2 } = await db.from('organisations')
        .select('id, segment, city, gstin, website, team_size, trades, onboarding_completed_at').in('id', ids);
      if (e2) throw e2;
      const byId = new Map((prof ?? []).map((p: any) => [p.id, p]));
      return (mine ?? []).map((m: any) => {
        const p: any = byId.get(m.organisation_id) ?? {};
        return { ...m, segment: p.segment ?? null, city: p.city ?? null, gstin: p.gstin ?? null, website: p.website ?? null,
                 team_size: p.team_size ?? null, trades: p.trades ?? [], onboarding_completed_at: p.onboarding_completed_at ?? null };
      });
    },
  });

  const list = orgs.data ?? [];
  // Prefer the stored choice; otherwise a buyer-side org the user owns; otherwise the first.
  const org = list.find((o) => o.organisation_id === current)
    ?? list.find((o) => o.org_type !== 'platform' && o.permissions.includes('org.manage'))
    ?? list[0];

  useEffect(() => {
    if (org && org.organisation_id !== current) {
      try { localStorage.setItem(KEY, org.organisation_id); } catch { /* private mode */ }
    }
  }, [org, current]);

  const choose = (id: string) => {
    setCurrent(id);
    try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  };

  const can = (perm: string) => !!org?.permissions.includes(perm);
  return { orgs: list, org, choose, can, isLoading: orgs.isLoading, error: orgs.error, refetch: orgs.refetch };
};
