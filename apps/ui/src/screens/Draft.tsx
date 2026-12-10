import type { ArtifactDto } from '@koinos/contracts';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, isNotFound } from '../api/client.js';
import { useRoomDetail } from '../api/places.js';
import { useSession } from '../api/queries.js';
import { useArtifact, useProposeSend, useSaveDraft } from '../api/sends.js';
import { StaleBadge } from '../decisions/StaleBadge.js';
import { attribute } from '../lib/attribution.js';
import { isController } from '../sends/controller.js';
import { SendCard } from '../sends/SendCard.js';
import { PageSubjectNote } from '../judgments/SubjectNote.js';
import { NotFound } from './NotFound.js';

function Editor({ artifact }: { artifact: ArtifactDto }) {
  const room = useRoomDetail(artifact.roomId);
  const session = useSession();
  const save = useSaveDraft(artifact.id, artifact.roomId);
  const propose = useProposeSend(artifact.id);
  const [text, setText] = useState(artifact.revision.body);
  const [dirtyOn, setDirtyOn] = useState<number | null>(null);
  const [issueKey, setIssueKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  // Follow the head when the editor has no unsaved changes.
  useEffect(() => {
    if (dirtyOn === null) setText(artifact.revision.body);
  }, [artifact.revision.body, dirtyOn]);

  const editable = isController(room.data, session.data?.actor.id);
  const generation = room.data?.controlGeneration ?? 0;
  const author = attribute(artifact.revision.author);
  const names = new Map<string, string>();
  for (const m of room.data?.members ?? []) names.set(m.principal.id, m.principal.displayName);
  const live = artifact.actions.filter((a) => a.state !== 'cancelled' && a.state !== 'retried');

  const onSave = () => {
    setNotice(null);
    save.mutate(
      {
        controlGeneration: generation,
        baseRevNo: artifact.headRevNo,
        body: text,
        basedOnDecisionRevisionIds: artifact.revision.basedOn,
        citesPublicationIds: artifact.revision.cites,
      },
      {
        onSuccess: () => setDirtyOn(null),
        onError: (error) =>
          setNotice(
            error instanceof ApiError && error.code === 'head_moved'
              ? 'Someone saved a newer revision. Your text is kept here; copy it, then reload.'
              : 'The draft was not saved. Try again.',
          ),
      },
    );
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
      <header>
        <p className="text-xs text-gray-600">
          <Link className="underline" to={`/rooms/${artifact.roomId}?panel=drafts`}>
            Drafts
          </Link>
        </p>
        <h1 className="text-lg font-semibold">{artifact.title}</h1>
        <p className="text-xs text-gray-600" data-testid="draft-meta">
          Revision {artifact.headRevNo} by {author.name}
          {author.labels.length > 0 ? ` (${author.labels.join(', ')})` : ''}
          {artifact.revision.runId ? ' · written by an agent run' : ''}
        </p>
        {artifact.revision.stale && <StaleBadge basis={artifact.revision.staleBasis} />}
        <PageSubjectNote
          roomId={artifact.roomId}
          kind="artifact_revision"
          subjectId={artifact.revision.id}
        />
      </header>
      <label className="flex flex-col gap-1 text-sm">
        Draft (Markdown)
        <textarea
          className="min-h-48 rounded border border-gray-300 p-2 font-mono text-sm"
          value={text}
          readOnly={!editable}
          onChange={(e) => {
            setText(e.target.value);
            setDirtyOn(artifact.headRevNo);
          }}
        />
      </label>
      {editable ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="rounded border border-gray-400 px-2 py-1 text-sm disabled:opacity-50"
            disabled={save.isPending || text === artifact.revision.body || text.trim() === ''}
            onClick={onSave}
          >
            Save revision
          </button>
          {notice && (
            <span role="status" className="text-sm text-red-700">
              {notice}
            </span>
          )}
        </div>
      ) : (
        <p className="text-sm text-gray-600">Only the current controller edits this draft.</p>
      )}
      {editable && (
        <form
          className="flex items-end gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            propose.mutate({ controlGeneration: generation, issueKey: issueKey.trim() });
          }}
        >
          <label className="flex flex-col gap-1">
            Jira issue
            <input
              className="rounded border border-gray-300 p-1"
              value={issueKey}
              placeholder="CKO-1"
              onChange={(e) => setIssueKey(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
            disabled={propose.isPending || !/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey.trim())}
          >
            Propose send
          </button>
          {propose.isError && (
            <span role="status" className="text-red-700">
              {propose.error instanceof ApiError && propose.error.code === 'connector_unavailable'
                ? 'Jira is not connected to this workspace.'
                : 'The send was not proposed.'}
            </span>
          )}
        </form>
      )}
      <div className="flex flex-col gap-3">
        {live.map((a) => (
          <SendCard key={a.id} action={a} names={names} />
        ))}
      </div>
    </div>
  );
}

/** Draft screen (10 §2): the head revision, save with the guarded base, propose a send and its Send cards. */
export function Draft() {
  const { artifactId } = useParams();
  const artifact = useArtifact(artifactId ?? '');
  if (!artifactId) return <NotFound />;
  if (artifact.isPending) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (artifact.isError) {
    if (isNotFound(artifact.error)) return <NotFound />;
    return <p className="p-6 text-sm text-red-700">Could not load this draft. Reload to retry.</p>;
  }
  return <Editor key={artifact.data.id} artifact={artifact.data} />;
}
