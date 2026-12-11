import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';
import { Button, Field, Input } from '../ui/index.js';
import { AuthCard, AuthLoading, FormError } from './AuthCard.js';

/** `/invite#<token>`: the token travels in the fragment and in bodies only (06). */
export function Invite() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const token = useLocation().hash.replace(/^#/, '');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');

  const preview = useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: () => client.previewInvitation(token),
    enabled: token.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const accept = useMutation({
    mutationFn: () =>
      client.acceptInvitation({
        token,
        email: (preview.data?.email ?? email).trim() || undefined,
        displayName: displayName.trim() || undefined,
        password: password || undefined,
      }),
    onSuccess: (session) => {
      queryClient.setQueryData(sessionKey, session);
      void navigate('/home', { replace: true });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    accept.mutate();
  };

  if (token.length === 0 || preview.isError) {
    return (
      <AuthCard
        title="Invitation not found"
        intro="This link is invalid, used or expired. Ask for a new one."
      />
    );
  }
  if (!preview.data) return <AuthLoading />;

  return (
    <AuthCard
      title={`Join ${preview.data.workspaceName}`}
      intro={preview.data.houseName ? `House: ${preview.data.houseName}` : undefined}
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        {preview.data.email ? (
          <p className="text-sm text-ink">Account: {preview.data.email}</p>
        ) : (
          <Field label="Email">
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        )}
        <Field label="Display name">
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Password (at least 8 characters)">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {accept.isError && <FormError>{accept.error.message}</FormError>}
        <Button type="submit" variant="primary" loading={accept.isPending}>
          {accept.isPending ? 'Joining…' : 'Create account and join'}
        </Button>
      </form>
    </AuthCard>
  );
}
