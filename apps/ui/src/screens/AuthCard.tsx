import type { ReactNode } from 'react';
import { Wordmark } from '../ui/index.js';

/** Centered card on the app background for the signed-out screens: wordmark, what Koinos is, then the form. */
export function AuthCard({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-app p-4">
      <div className="flex flex-col items-center gap-1 text-center">
        <Wordmark size={24} className="text-base" />
        <p className="text-sm text-ink-muted">
          A shared workspace where people and agents work together in rooms.
        </p>
      </div>
      <div className="w-full max-w-sm rounded-container border border-transparent bg-surface p-6 shadow-border">
        <h1 className="text-lg font-semibold text-ink-strong">{title}</h1>
        {intro && <p className="mt-1 text-sm text-ink-muted">{intro}</p>}
        {children && <div className="mt-4">{children}</div>}
      </div>
    </main>
  );
}

export function AuthLoading() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-app">
      <p className="text-sm text-ink-muted">Loading…</p>
    </main>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-danger-ink">
      {children}
    </p>
  );
}
