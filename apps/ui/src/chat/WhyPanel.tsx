import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useProvenance } from '../api/chat-queries.js';
import { Button, Card, cx } from '../ui/index.js';
import { deniedLine, hiddenLine, sourceLine } from './why-lines.js';

/** "Why?" on an agent message: the manifest sources the viewer may read, and how many they may not (10 §4, INV-04). */
export function WhyPanel({ messageId }: { messageId: string }) {
  const [open, setOpen] = useState(false);
  const why = useProvenance(messageId, open);
  return (
    <div className="mt-2 text-xs">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        className="-ml-2 text-ink-muted"
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight
          aria-hidden
          size={16}
          strokeWidth={2}
          absoluteStrokeWidth
          className={cx(open && 'rotate-90')}
        />
        Why?
      </Button>
      {open && (
        <Card
          role="region"
          aria-label="Why this answer"
          className="mt-1 flex flex-col gap-1.5 bg-surface p-3 text-ink"
        >
          {why.isPending && <p className="text-ink-muted">Loading�</p>}
          {why.isError && (
            <p role="alert" className="text-danger-ink">
              Could not load the sources. Try again.
            </p>
          )}
          {why.data && (
            <>
              <ul className="list-disc pl-4">
                {why.data.sources.map((s) => (
                  <li key={`${s.kind}:${s.id}:${s.revision}`} data-testid="why-source">
                    {sourceLine(s)}
                  </li>
                ))}
              </ul>
              {hiddenLine(why.data.hiddenCount) && (
                <p data-testid="why-hidden" className="text-ink-muted">
                  {hiddenLine(why.data.hiddenCount)}
                </p>
              )}
              {deniedLine(why.data.deniedReadCount) && (
                <p data-testid="why-denied" className="text-ink-muted">
                  {deniedLine(why.data.deniedReadCount)}
                </p>
              )}
            </>
          )}
        </Card>
      )}
    </div>
  );
}
