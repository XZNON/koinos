import type { JudgmentSubjectKind } from '@koinos/contracts';
import { useJudgmentFeed, useSubjectJudgment } from '../api/judgments.js';
import { AdvisoryNote } from './AdvisoryNote.js';

/** The conflict note of one subject; renders nothing when there is none (provider down, below threshold, dismissed). */
export function SubjectNote({
  roomId,
  kind,
  subjectId,
}: {
  roomId: string;
  kind: JudgmentSubjectKind;
  subjectId: string;
}) {
  const judgment = useSubjectJudgment(roomId, kind, subjectId);
  if (judgment?.op !== 'conflict_warning') return null;
  return <AdvisoryNote roomId={roomId} judgmentId={judgment.judgmentId} refs={judgment.refs} />;
}

/** A page-level mount (Draft, Task): follows the room feed itself, then shows the subject's note. */
export function PageSubjectNote(props: {
  roomId: string;
  kind: JudgmentSubjectKind;
  subjectId: string;
}) {
  useJudgmentFeed(props.roomId);
  return <SubjectNote {...props} />;
}
