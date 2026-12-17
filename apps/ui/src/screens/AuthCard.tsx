import type { ReactNode } from 'react';
import { Landscape } from '../ui/Landscape.js';
import { ThemeToggle } from '../theme/index.js';
import { Wordmark } from '../ui/index.js';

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
    <main className="auth">
      <div className="auth-cover">
        <Landscape full />
        <Wordmark size={34} className="auth-brand" />
        <div className="auth-copy">
          <p className="display">
            One room.
            <br />
            <em>Many minds.</em>
          </p>
          <p>A shared workspace where people and agents work together in rooms.</p>
        </div>
      </div>
      <div className="auth-side">
        <div className="absolute right-5 top-5">
          <ThemeToggle />
        </div>
        <section className="auth-form">
          <h1 className="display text-ink-strong">{title}</h1>
          {intro && <p className="mt-2 text-sm text-ink-muted">{intro}</p>}
          {children && <div className="mt-8">{children}</div>}
        </section>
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
