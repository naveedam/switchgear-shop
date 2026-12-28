/* eslint-disable @typescript-eslint/no-explicit-any -- untyped RPCs until types.ts is regenerated */
import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const db = supabase as unknown as { rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: any }> };

interface Preview { organisation_name: string; role_name: string; email: string; status: string; expired: boolean }

const InvitePage: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading, user } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const validToken = /^[0-9a-f-]{36}$/i.test(token);

  const preview = useQuery({
    enabled: validToken,
    queryKey: ['invite', token],
    queryFn: async (): Promise<Preview | null> => {
      const { data, error } = await db.rpc('invitation_preview', { p_token: token });
      if (error) throw error;
      return (data && data[0]) || null;
    },
  });

  const next = encodeURIComponent(`/invite/${token}`);
  const p = preview.data;
  const usable = p && p.status === 'pending' && !p.expired;

  const accept = async () => {
    setBusy(true); setError(null);
    const { error } = await db.rpc('accept_invitation', { p_token: token });
    setBusy(false);
    if (error) { setError(error.message); return; }
    navigate('/account/team', { replace: true });
  };

  return (
    <div className="container-wide flex min-h-[60vh] items-center justify-center py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Team invitation</CardTitle>
          {usable && (
            <CardDescription>
              You’ve been invited to join <span className="font-semibold text-foreground">{p!.organisation_name}</span> as {p!.role_name}.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {(!validToken || (preview.isSuccess && !p)) && <p>This invitation link isn’t valid. Ask for a new one.</p>}
          {p && p.status === 'accepted' && <p>This invitation has already been used. <Link to="/account/team" className="text-primary underline">Open your team</Link>.</p>}
          {p && (p.status === 'revoked' || p.status === 'expired' || p.expired) && p.status !== 'accepted' && (
            <p>This invitation has expired or was cancelled. Ask for a new one.</p>
          )}

          {usable && !isLoading && (
            isAuthenticated ? (
              <>
                <p className="text-sm text-muted-foreground">
                  It was sent to {p!.email}. You’re signed in as {user?.email}.
                </p>
                <Button className="w-full" onClick={accept} disabled={busy}>{busy ? 'Joining…' : `Join ${p!.organisation_name}`}</Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Sign in or create an account with {p!.email} to accept.</p>
                <div className="flex gap-2">
                  <Button asChild className="flex-1"><Link to={`/login?next=${next}`}>Sign in</Link></Button>
                  <Button asChild variant="outline" className="flex-1"><Link to={`/register?next=${next}`}>Create account</Link></Button>
                </div>
              </>
            )
          )}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
};

export default InvitePage;
