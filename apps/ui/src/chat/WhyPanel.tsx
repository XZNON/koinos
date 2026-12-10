import { useState } from 'react';
import { useProvenance } from '../api/chat-queries.js';

/** "Why?" on an agent message: the manifest sources the viewer may read, and how many they may not (10 §4, INV-04). */
export function WhyPanel({ messageId }: { messageId: string }) {
  const [open, setOpen] = useState(false);
  const why = useProvenance(messageId, open);
  return (
    <div className="mt-1 text-xs">
      <button
        type="button"
        aria-expanded={open}
        className="underline"
        onClick={() => setOpen((v) => !v)}
      >
        Why?
      </button>
      {open && (
        <div role="region" aria-label="Why this answer" className="mt-1 rounded bg-gray-50 p-2">
          {why.isPending && <p>Loading…</p>}
          {why.isError && <p role="alert">Could not load the sources. Try again.</p>}
          {why.data && (
            <>
              <ul className="list-disc pl-4">
                {why.data.sources.map((s) => (
                  <li key={`${s.kind}:${s.id}:${s.revision}`} data-testid="why-source">
                    {s.kind.replace('_', ' ')} · revision {s.revision} · {s.reason}
                  </li>
                ))}
              </ul>
              {why.data.hiddenCount > 0 && (
                <p data-testid="why-hidden">
                  {why.data.hiddenCount} {why.data.hiddenCount === 1 ? 'source' : 'sources'} not
                  shown
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
