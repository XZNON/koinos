import type { MessageDto } from '@koinos/contracts';
import { SubjectNote } from '../../judgments/SubjectNote.js';

/** The conflict advisory under an agent's message (S12). The agent's own label stays on the message. */
export function MessageNote({ message }: { message: MessageDto }) {
  return (
    <div className="w-full">
      <SubjectNote roomId={message.roomId} kind="message" subjectId={message.id} />
    </div>
  );
}
