import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';

/** `/reset#<token>`: sets a new password; the token travels in the fragment and the body only. */
export function ResetPassword() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const token = useLocation().hash.replace(/^#/, '');
  const [password, setPassword] = useState('');
  const reset = useMutation({
    mutationFn: () => client.acceptInvitation({ token, password }),
    onSuccess: (session) => {
      queryClient.setQueryData(sessionKey, session);
      void navigate('/home', { replace: true });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    reset.mutate();
  };

  if (token.length === 0) {
    return (
      <main className="mx-auto mt-24 max-w-sm p-4">
        <h1 className="text-xl font-semibold">Reset link not found</h1>
        <p className="text-sm">
          This link is invalid, used or expired. Ask an admin for a new one.
        </p>
      </main>
    );
  }
  return (
    <main className="mx-auto mt-24 max-w-sm p-4">
      <h1 className="mb-4 text-xl font-semibold">Set a new password</h1>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          New password (at least 8 characters)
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
        {reset.isError && (
          <p role="alert" className="text-sm text-red-700">
            {isNotFound(reset.error)
              ? 'This link is invalid, used or expired. Ask an admin for a new one.'
              : reset.error.message}
          </p>
        )}
        <button
          type="submit"
          disabled={reset.isPending}
          className="rounded bg-gray-900 p-2 text-sm text-white disabled:opacity-50"
        >
          {reset.isPending ? 'Saving…' : 'Set password'}
        </button>
      </form>
    </main>
  );
}
