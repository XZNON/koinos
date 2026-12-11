import { normalizeAccountLinkCode } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';
import { Button, Field, Input } from '../ui/index.js';
import { AuthCard, AuthLoading, FormError } from './AuthCard.js';

/** `/link#<code>` (standalone, 10 §2): join this account to the Jira person that made the code. */
export function Link() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const typed = useLocation().hash.replace(/^#/, '');
  // Case, spaces and Crockford look-alikes are forgiven (ruling 13).
  const code = normalizeAccountLinkCode(typed);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const preview = useQuery({
    queryKey: ['link-preview', code],
    queryFn: () => client.previewInvitation(code ?? ''),
    enabled: code !== null,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const redeem = useMutation({
    mutationFn: () => client.acceptInvitation({ token: code ?? '', email: email.trim(), password }),
    onSuccess: (session) => {
      queryClient.setQueryData(sessionKey, session);
      void navigate('/home', { replace: true });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    redeem.mutate();
  };

  if (code === null || preview.isError || (preview.data && preview.data.kind !== 'account_link')) {
    return (
      <AuthCard
        title="Link code not found"
        intro="This code is invalid, used or expired. Create a new one in Jira under Settings."
      />
    );
  }
  if (!preview.data) return <AuthLoading />;

  return (
    <AuthCard
      title="Link your account"
      intro={`This connects your Koinos account to your Jira identity in ${preview.data.workspaceName}.`}
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Email">
          <Input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password (a new account needs at least 8 characters)">
          <Input
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {redeem.isError && <FormError>{redeem.error.message}</FormError>}
        <Button type="submit" variant="primary" loading={redeem.isPending}>
          {redeem.isPending ? 'Linking…' : 'Sign in or create account, then link'}
        </Button>
      </form>
    </AuthCard>
  );
}
