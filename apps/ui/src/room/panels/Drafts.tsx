import { FileText, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuditEvents, useRoomDetail } from '../../api/places.js';
import { useSession } from '../../api/queries.js';
import { useArtifacts, useCreateDraft } from '../../api/sends.js';
import { isController } from '../../sends/controller.js';
import { Button, Card, EmptyState, Field, Input, Textarea } from '../../ui/index.js';
import { renderEvent } from '../event-renderers/index.js';
import { formState } from './form-state.js';

/** The controller starts a draft here; everyone else only reads (10 §2). */
function NewDraftForm({
  roomId,
  generation,
  onClose,
}: {
  roomId: string;
  generation: number;
  onClose: () => void;
}) {
  const create = useCreateDraft(roomId);
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  return (
    <Card className="mb-4 p-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(
            { controlGeneration: generation, title: title.trim(), body },
            {
              onSuccess: (a) => {
                onClose();
                void navigate(`/rooms/${roomId}/artifacts/${a.id}`);
              },
            },
          );
        }}
      >
        <Field label="Draft title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Draft text">
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button
            type="submit"
            variant="primary"
            disabled={create.isPending || title.trim() === '' || body.trim() === ''}
          >
            Create draft
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
        {create.isError && (
          <span role="status" className="text-danger-ink">
            The draft was not created.
          </span>
        )}
      </form>
    </Card>
  );
}

/** Room · drafts (10 §2): the room's drafts, and the send events shown through the event renderers. */
export function Drafts({ roomId }: { roomId: string }) {
  const drafts = useArtifacts(roomId);
  const room = useRoomDetail(roomId);
  const session = useSession();
  const [creating, setCreating] = useState(false);
  const canCreate = Boolean(room.data && isController(room.data, session.data?.actor.id));
  const newDraft =
    canCreate && !creating ? (
      <Button variant="secondary" size="sm" onClick={() => setCreating(true)}>
        <Plus aria-hidden size={16} strokeWidth={2} absoluteStrokeWidth />
        New draft
      </Button>
    ) : null;
  const { events } = useAuditEvents(roomId);
  const lines = events
    .map((e) => ({ seq: e.seq, at: e.createdAt, line: renderEvent(e, roomId) }))
    .filter((x) => x.line !== null)
    .reverse()
    .slice(0, 20);

  if (drafts.isError) return <p className="p-3 text-sm">You no longer have access to this room</p>;
  return (
    <div className="p-3 text-sm">
      {creating && room.data && (
        <div hidden={!canCreate}>
          <NewDraftForm
            roomId={roomId}
            generation={room.data.controlGeneration}
            onClose={() => setCreating(false)}
          />
        </div>
      )}
      {formState(creating, canCreate) === 'kept' && (
        <p role="status" className="mb-3 text-xs text-ink-muted">
          Your draft is kept until you control the room again.
        </p>
      )}
      {newDraft && drafts.data && drafts.data.length > 0 && <div className="mb-3">{newDraft}</div>}
      {drafts.isPending ? (
        <p className="text-ink-muted">Loading…</p>
      ) : drafts.data.length === 0 ? (
        <EmptyState icon={FileText} title="No drafts yet." action={newDraft}>
          {canCreate ? undefined : 'Whoever controls the room can start a draft.'}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-2">
          {drafts.data.map((d) => (
            <li key={d.id} data-testid="draft-row">
              <Card interactive className="flex items-center gap-2 p-3">
                <FileText
                  aria-hidden
                  size={16}
                  strokeWidth={1.5}
                  absoluteStrokeWidth
                  className="shrink-0 text-ink-muted"
                />
                <Link
                  className="min-w-0 flex-1 truncate font-medium text-ink-strong underline-offset-2 hover:underline"
                  to={`/rooms/${roomId}/artifacts/${d.id}`}
                >
                  {d.title}
                </Link>{' '}
                <span className="text-xs text-ink-muted">revision {d.headRevNo}</span>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && (
        <>
          <h2 className="mt-5 mb-2 text-xs font-semibold text-ink-muted">Sends</h2>
          <ol className="flex flex-col border-l border-line pl-3">
            {lines.map(({ seq, at, line }) => (
              <li key={seq} data-testid="send-event" className="relative py-1">
                <span
                  aria-hidden
                  className="absolute top-2.5 -left-[17px] size-2 rounded-full bg-field-line"
                />
                <time className="mr-2 text-xs text-ink-muted tabular-nums" dateTime={at}>
                  {new Date(at).toLocaleTimeString()}
                </time>
                {line?.to ? (
                  <Link className="text-accent-ink underline underline-offset-2" to={line.to}>
                    {line.text}
                  </Link>
                ) : (
                  line?.text
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
