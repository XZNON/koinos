import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, cx } from '../ui/index.js';

// better-ui icon-transitions: both icons stay in one grid cell; reduced motion keeps only the opacity fade.
const layer = cx(
  '[grid-area:1/1] transition-[opacity,filter,scale] duration-300',
  'ease-[cubic-bezier(0.2,0,0,1)]',
  'motion-reduce:scale-100 motion-reduce:blur-[0px]',
);
const shown = 'scale-100 opacity-100 blur-[0px]';
const hidden = 'scale-[0.25] opacity-0 blur-[4px]';

/** Copies `text` to the clipboard; the icon cross-fades copy to check for two seconds. The text is not stored. */
export function CopyButton({ text, label = 'Copy token' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(
            () => setCopied(true),
            () => undefined,
          );
        }}
      >
        <span aria-hidden className="grid place-items-center">
          <span className={cx(layer, copied ? hidden : shown)}>
            <Copy size={16} strokeWidth={2} absoluteStrokeWidth />
          </span>
          <span className={cx(layer, copied ? shown : hidden)}>
            <Check size={16} strokeWidth={2} absoluteStrokeWidth />
          </span>
        </span>
        {label}
      </Button>
      <span role="status" className="sr-only">
        {copied ? 'Copied to clipboard' : ''}
      </span>
    </>
  );
}
