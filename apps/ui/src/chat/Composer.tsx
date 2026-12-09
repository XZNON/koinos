import { useState } from 'react';
import type { FormEvent } from 'react';
import { usePostMessage } from '../api/queries.js';

export function Composer({ roomId }: { roomId: string }) {
  const [text, setText] = useState('');
  const post = usePostMessage(roomId);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim().length === 0 || post.isPending) return;
    post.mutate(text, { onSuccess: () => setText('') });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-gray-200 p-3">
      <textarea
        aria-label="Message"
        className="min-h-16 rounded border border-gray-300 p-2 text-sm"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {post.isError && (
        <p role="alert" className="text-sm text-red-700">
          {post.error.message} Try again; sending twice will not post it twice.
        </p>
      )}
      <button
        type="submit"
        disabled={post.isPending || text.trim().length === 0}
        className="self-end rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-50"
      >
        {post.isPending ? 'Sending…' : 'Send'}
      </button>
    </form>
  );
}
