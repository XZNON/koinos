import type { MessageDto, PrincipalRef } from '@koinos/contracts';
import { useEffect, useRef } from 'react';

/** 10 §3: people by display name; agents carry a label; system is "Koinos". */
export function authorName(author: PrincipalRef): string {
  if (author.kind === 'system') return 'Koinos';
  if (author.actsFor) return `${author.displayName} for ${author.actsFor.displayName}`;
  return author.displayName;
}

function labels(author: PrincipalRef): string[] {
  const out: string[] = [];
  if (author.kind === 'agent') out.push('Agent');
  if (author.kind === 'external_agent') out.push('Agent', 'External');
  if (author.simulated) out.push('Simulated');
  return out;
}

export function MessageList({ messages }: { messages: MessageDto[] }) {
  const end = useRef<HTMLDivElement>(null);
  const count = messages.length;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count]);

  if (messages.length === 0) {
    return (
      <p className="p-6 text-sm text-gray-500">
        People talk here freely. Address an agent with @, a reply or the agent picker to get an
        answer.
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-3 p-4" aria-label="Messages">
      {messages.map((message) => (
        <li key={message.id} data-testid="message" data-seq={message.seq} className="text-sm">
          <div className="flex items-baseline gap-2 text-xs text-gray-600">
            <span className="font-medium text-gray-900">{authorName(message.author)}</span>
            {labels(message.author).map((label) => (
              <span key={label} className="rounded bg-gray-100 px-1">
                {label}
              </span>
            ))}
            <time dateTime={message.createdAt}>
              {new Date(message.createdAt).toLocaleTimeString()}
            </time>
          </div>
          <p className="whitespace-pre-wrap">{message.body}</p>
        </li>
      ))}
      <div ref={end} />
    </ol>
  );
}
