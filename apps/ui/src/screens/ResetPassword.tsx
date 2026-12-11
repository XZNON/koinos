import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';
import { Button, Field, Input } from '../ui/index.js';
import { AuthCard, FormError } from './AuthCard.js';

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
      <AuthCard
        title="Reset link not found"
        intro="This link is invalid, used or expired. Ask an admin for a new one."
      />
    );
  }
  return (
    <AuthCard title="Set a new password">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="New password (at least 8 characters)">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {reset.isError && (
          <FormError>
            {isNotFound(reset.error)
              ? 'This link is invalid, used or expired. Ask an admin for a new one.'
              : reset.error.message}
          </FormError>
        )}
        <Button type="submit" variant="primary" loading={reset.isPending}>
          {reset.isPending ? 'Saving…' : 'Set password'}
        </Button>
      </form>
    </AuthCard>
  );
}
