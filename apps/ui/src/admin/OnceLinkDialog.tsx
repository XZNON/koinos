import { Button } from '../ui/index.js';
import type { OnceLinkState } from './once-link.js';

/** Shows a one-time link (DN-1). The parent keeps it in state only and drops it on close. */
export function OnceLinkDialog({ state, onClose }: { state: OnceLinkState; onClose: () => void }) {
  if (!state.link) return null;
  return (
    <div
      role="dialog"
      aria-label={state.label ?? 'Link'}
      className="my-3 rounded-card bg-warning-soft p-3 text-sm text-warning-ink"
    >
      <p className="mb-2 font-medium">{state.label}: copy this link now. It is shown only once.</p>
      <input
        readOnly
        aria-label="One-time link"
        value={state.link}
        className="w-full rounded-control border border-field-line bg-surface p-1.5 font-mono text-xs text-ink-strong"
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button className="mt-2" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}
