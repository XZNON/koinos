import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';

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
      <main className="mx-auto mt-24 max-w-sm p-4">
        <h1 className="text-xl font-semibold">Invitation not found</h1>
        <p className="text-sm">This link is invalid, used or expired. Ask for a new one.</p>
      </main>
    );
  }
  if (!preview.data) return <p className="p-6 text-sm text-gray-500">Loading…</p>;

  return (
    <main className="mx-auto mt-24 max-w-sm p-4">
      <h1 className="mb-1 text-xl font-semibold">Join {preview.data.workspaceName}</h1>
      {preview.data.houseName && <p className="text-sm">House: {preview.data.houseName}</p>}
      <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
        {preview.data.email ? (
          <p className="text-sm">Account: {preview.data.email}</p>
        ) : (
          <label className="flex flex-col gap-1 text-sm">
            Email
            <input
              type="email"
              required
              className="rounded border border-gray-300 p-2"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Display name
          <input
            className="rounded border border-gray-300 p-2"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Password (at least 8 characters)
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            className="rounded border border-gray-300 p-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {accept.isError && (
          <p role="alert" className="text-sm text-red-700">
            {accept.error.message}
          </p>
        )}
        <button
          type="submit"
          disabled={accept.isPending}
          className="rounded bg-gray-900 p-2 text-sm text-white disabled:opacity-50"
        >
          {accept.isPending ? 'Joining…' : 'Create account and join'}
        </button>
      </form>
    </main>
  );
}
