import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Button, Card } from '../ui/index.js';
import './help.css';
import { helpStorage, WELCOME_KEY } from './storage.js';
import { useTour } from './TourProvider.js';

const stagger = (index: number): CSSProperties => ({ animationDelay: `${index * 100}ms` });

function Part({ index, children }: { index: number; children: ReactNode }) {
  return (
    <div className="help-enter" style={stagger(index)}>
      {children}
    </div>
  );
}

/**
 * First-run card for the top of Home: inline, never an overlay. Its hidden state is kept in
 * `localStorage` (`koinos.welcome.v1`), or in memory when storage throws.
 */
export function WelcomeCard() {
  const [hidden, setHidden] = useState(() => helpStorage.get(WELCOME_KEY) === '1');
  const tour = useTour();
  if (hidden) return null;
  return (
    <Card aria-label="Welcome" role="region" className="m-4 p-5">
      <Part index={0}>
        <h2 className="text-base font-semibold tracking-tight text-ink-strong">
          Welcome to Koinos
        </h2>
      </Part>
      <Part index={1}>
        <p className="mt-1 text-sm text-ink">
          Koinos is a workspace where people and agents work together in shared rooms.
        </p>
        <ul className="mt-2 hidden list-disc space-y-1 pl-5 text-sm text-ink md:block">
          <li>This Home is your own private room with your personal agent.</li>
          <li>Houses hold rooms. In a room, address an agent with @ to get an answer.</li>
          <li>Nothing goes to Jira until a publisher approves the exact draft.</li>
        </ul>
      </Part>
      <Part index={2}>
        <div className="mt-4 flex gap-2">
          <Button variant="primary" size="sm" onClick={tour.start}>
            Start the tour
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              helpStorage.set(WELCOME_KEY, '1');
              setHidden(true);
            }}
          >
            Hide welcome
          </Button>
        </div>
      </Part>
    </Card>
  );
}
