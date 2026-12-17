import type { ArtifactDto } from '@koinos/contracts';
import { ArrowLeft } from 'lucide-react';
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
import { InfoTip } from '../help/index.js';
import { Avatar, Button, Field, Input, Panel, Textarea } from '../ui/index.js';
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
    <div className="workspace-page mx-auto flex w-full max-w-4xl flex-col gap-4 p-6 text-sm text-ink">
      <header className="flex flex-col gap-2">
        <Link
          className="inline-flex w-fit items-center gap-1 text-xs text-ink-muted transition-[color] duration-150 ease-out hover:text-ink-strong"
          to={`/rooms/${artifact.roomId}?panel=drafts`}
        >
          <ArrowLeft aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
          Drafts
        </Link>
        <div className="flex items-center gap-2">
          <h1 className="detail-title text-ink-strong">{artifact.title}</h1>
          <InfoTip screen="this draft" topic="drafts">
            A draft is a Markdown document with revisions; a save names the revision it is based on,
            so nobody overwrites newer work. Nothing goes to Jira until a publisher approves the
            exact revision on the send card.
          </InfoTip>
        </div>
        <p className="flex items-center gap-2 text-xs text-ink-muted" data-testid="draft-meta">
          <Avatar
            name={author.name}
            id={artifact.revision.author.id}
            kind={artifact.revision.author.kind === 'user' ? 'person' : 'agent'}
            size={20}
          />
          <span>
            Revision {artifact.headRevNo} by {author.name}
            {author.labels.length > 0 ? ` (${author.labels.join(', ')})` : ''}
            {artifact.revision.runId ? ' · written by an agent run' : ''}
          </span>
        </p>
        {artifact.revision.stale && <StaleBadge basis={artifact.revision.staleBasis} />}
        <PageSubjectNote
          roomId={artifact.roomId}
          kind="artifact_revision"
          subjectId={artifact.revision.id}
        />
      </header>
      <Panel className="flex flex-col gap-3">
        <Field label="Draft (Markdown)">
          <Textarea
            className="min-h-64 border-transparent bg-app font-mono leading-relaxed"
            value={text}
            readOnly={!editable}
            onChange={(e) => {
              setText(e.target.value);
              setDirtyOn(artifact.headRevNo);
            }}
          />
        </Field>
        {editable ? (
          <div className="flex items-center gap-3">
            <Button
              variant="primary"
              disabled={save.isPending || text === artifact.revision.body || text.trim() === ''}
              onClick={onSave}
            >
              Save revision
            </Button>
            {notice && (
              <span role="status" className="text-danger-ink">
                {notice}
              </span>
            )}
          </div>
        ) : (
          <p className="text-ink-muted">Only the current controller edits this draft.</p>
        )}
      </Panel>
      {editable && (
        <Panel>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              propose.mutate({ controlGeneration: generation, issueKey: issueKey.trim() });
            }}
          >
            <Field label="Jira issue">
              <Input
                value={issueKey}
                placeholder="CKO-1"
                onChange={(e) => setIssueKey(e.target.value)}
              />
            </Field>
            <Button
              type="submit"
              disabled={propose.isPending || !/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey.trim())}
            >
              Propose send
            </Button>
            {propose.isError && (
              <span role="status" className="text-danger-ink">
                {propose.error instanceof ApiError && propose.error.code === 'connector_unavailable'
                  ? 'Jira is not connected to this workspace.'
                  : 'The send was not proposed.'}
              </span>
            )}
          </form>
        </Panel>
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
  if (artifact.isPending) return <p className="p-6 text-sm text-ink-muted">Loading…</p>;
  if (artifact.isError) {
    if (isNotFound(artifact.error)) return <NotFound />;
    return (
      <p className="p-6 text-sm text-danger-ink">Could not load this draft. Reload to retry.</p>
    );
  }
  return <Editor key={artifact.data.id} artifact={artifact.data} />;
}
