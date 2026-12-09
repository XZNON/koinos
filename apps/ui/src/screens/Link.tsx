import { normalizeAccountLinkCode } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';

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
      <main className="mx-auto mt-24 max-w-sm p-4">
        <h1 className="text-xl font-semibold">Link code not found</h1>
        <p className="text-sm">
          This code is invalid, used or expired. Create a new one in Jira under Settings.
        </p>
      </main>
    );
  }
  if (!preview.data) return <p className="p-6 text-sm text-gray-500">Loading…</p>;

  return (
    <main className="mx-auto mt-24 max-w-sm p-4">
      <h1 className="mb-1 text-xl font-semibold">Link your account</h1>
      <p className="text-sm">
        This connects your Koinos account to your Jira identity in {preview.data.workspaceName}.
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            className="rounded border border-gray-300 p-2"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Password (a new account needs at least 8 characters)
          <input
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            className="rounded border border-gray-300 p-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {redeem.isError && (
          <p role="alert" className="text-sm text-red-700">
            {redeem.error.message}
          </p>
        )}
        <button
          type="submit"
          disabled={redeem.isPending}
          className="rounded bg-gray-900 p-2 text-sm text-white disabled:opacity-50"
        >
          {redeem.isPending ? 'Linking…' : 'Sign in or create account, then link'}
        </button>
      </form>
    </main>
  );
}
