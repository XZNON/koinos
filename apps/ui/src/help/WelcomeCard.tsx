import { ArrowRight, Compass, X } from 'lucide-react';
import { useState } from 'react';
import { Button, IconButton } from '../ui/index.js';
import { Landscape } from '../ui/Landscape.js';
import './help.css';
import { helpStorage, WELCOME_KEY } from './storage.js';
import { useTour } from './TourProvider.js';

/** First-run tour stays inline. The quiet state is remembered only on this device. */
export function WelcomeCard() {
  const [hidden, setHidden] = useState(() => helpStorage.get(WELCOME_KEY) === '1');
  const tour = useTour();
  if (hidden) return null;
  return (
    <section aria-label="Welcome" className="welcome">
      <Landscape />
      <div className="welcome-copy">
        <h2 className="display help-enter">Welcome to Koinos</h2>
        <p className="help-enter" style={{ animationDelay: '100ms' }}>
          Your private room is here. Join shared rooms to work with people and agents.
        </p>
        <Button
          size="sm"
          variant="ghost"
          className="tour-start help-enter"
          style={{ animationDelay: '200ms' }}
          onClick={tour.start}
        >
          <Compass aria-hidden size={15} absoluteStrokeWidth strokeWidth={1.5} />
          Start the tour <ArrowRight aria-hidden size={14} absoluteStrokeWidth strokeWidth={1.5} />
        </Button>
      </div>
      <IconButton
        size="sm"
        className="welcome-hide"
        label="Hide welcome"
        title="Hide welcome"
        onClick={() => {
          helpStorage.set(WELCOME_KEY, '1');
          setHidden(true);
        }}
      >
        <X aria-hidden size={16} absoluteStrokeWidth strokeWidth={1.5} />
      </IconButton>
    </section>
  );
}
