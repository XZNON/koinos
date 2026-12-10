import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuditEvents, useRoomDetail } from '../../api/places.js';
import { useSession } from '../../api/queries.js';
import { useArtifacts, useCreateDraft } from '../../api/sends.js';
import { renderEvent } from '../event-renderers/index.js';

/** The controller starts a draft here; everyone else only reads (10 §2). */
function NewDraft({ roomId }: { roomId: string }) {
  const room = useRoomDetail(roomId);
  const session = useSession();
  const create = useCreateDraft(roomId);
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const controller = room.data?.controller ?? room.data?.lead;
  if (!room.data || !controller || controller.id !== session.data?.actor.id) return null;
  const generation = room.data.controlGeneration;
  return (
    <form
      className="mb-3 flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          { controlGeneration: generation, title: title.trim(), body },
          { onSuccess: (a) => void navigate(`/rooms/${roomId}/artifacts/${a.id}`) },
        );
      }}
    >
      <label className="flex flex-col">
        Draft title
        <input
          className="rounded border border-gray-300 p-1"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="flex flex-col">
        Draft text
        <textarea
          className="rounded border border-gray-300 p-1"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <button
        type="submit"
        className="self-start rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
        disabled={create.isPending || title.trim() === '' || body.trim() === ''}
      >
        Create draft
      </button>
      {create.isError && (
        <span role="status" className="text-red-700">
          The draft was not created.
        </span>
      )}
    </form>
  );
}

/** Room · drafts (10 §2): the room's drafts, and the send events shown through the event renderers. */
export function Drafts({ roomId }: { roomId: string }) {
  const drafts = useArtifacts(roomId);
  const { events } = useAuditEvents(roomId);
  const lines = events
    .map((e) => ({ seq: e.seq, at: e.createdAt, line: renderEvent(e, roomId) }))
    .filter((x) => x.line !== null)
    .reverse()
    .slice(0, 20);

  if (drafts.isError) return <p className="p-3 text-sm">You no longer have access to this room</p>;
  return (
    <div className="p-3 text-sm">
      <NewDraft roomId={roomId} />
      {drafts.isPending ? (
        <p className="text-gray-500">Loading…</p>
      ) : drafts.data.length === 0 ? (
        <p className="text-gray-600">No drafts yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {drafts.data.map((d) => (
            <li key={d.id} data-testid="draft-row">
              <Link className="underline" to={`/rooms/${roomId}/artifacts/${d.id}`}>
                {d.title}
              </Link>{' '}
              <span className="text-xs text-gray-600">revision {d.headRevNo}</span>
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && (
        <>
          <h2 className="mt-4 text-xs font-semibold uppercase text-gray-600">Sends</h2>
          <ul className="mt-1 flex flex-col gap-1">
            {lines.map(({ seq, at, line }) => (
              <li key={seq} data-testid="send-event">
                <time className="mr-2 text-xs text-gray-600" dateTime={at}>
                  {new Date(at).toLocaleTimeString()}
                </time>
                {line?.to ? (
                  <Link className="underline" to={line.to}>
                    {line.text}
                  </Link>
                ) : (
                  line?.text
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
