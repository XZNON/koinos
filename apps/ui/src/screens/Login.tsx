import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { sessionKey } from '../api/queries.js';
import { Button, Field, Input, IconButton } from '../ui/index.js';
import { AuthCard, FormError } from './AuthCard.js';

export function Login() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [visible, setVisible] = useState(false);
  const [password, setPassword] = useState('');
  const signIn = useMutation({
    mutationFn: () => client.signIn({ email, password }),
    onSuccess: (session) => {
      queryClient.setQueryData(sessionKey, session);
      void navigate('/home', { replace: true });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    signIn.mutate();
  };

  return (
    <AuthCard title="Sign in to Koinos">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Email">
          <Input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <div className="relative">
          <Field label="Password">
            <Input
              type={visible ? 'text' : 'password'}
              className="pr-12"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <IconButton
            className="absolute bottom-1.5 right-2"
            label={visible ? 'Mask password' : 'Show password'}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </IconButton>
        </div>
        {signIn.isError && <FormError>{signIn.error.message}</FormError>}
        <Button type="submit" variant="primary" loading={signIn.isPending}>
          {signIn.isPending ? 'Signing in…' : 'Sign in'}{' '}
          {!signIn.isPending && <ArrowRight aria-hidden size={16} absoluteStrokeWidth />}
        </Button>
      </form>
    </AuthCard>
  );
}
