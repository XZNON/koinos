import type { OnceLinkState } from './once-link.js';

/** Shows a one-time link (DN-1). The parent keeps it in state only and drops it on close. */
export function OnceLinkDialog({ state, onClose }: { state: OnceLinkState; onClose: () => void }) {
  if (!state.link) return null;
  return (
    <div
      role="dialog"
      aria-label={state.label ?? 'Link'}
      className="my-3 rounded border border-yellow-400 bg-yellow-50 p-3 text-sm"
    >
      <p className="mb-1 font-medium">{state.label}: copy this link now. It is shown only once.</p>
      <input
        readOnly
        aria-label="One-time link"
        value={state.link}
        className="w-full rounded border border-gray-300 p-1 font-mono text-xs"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button type="button" className="mt-2 underline" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
