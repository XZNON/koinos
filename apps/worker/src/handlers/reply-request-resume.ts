import { resumeReplyRequest } from '@koinos/core';
import type { JobHandler } from './index.js';

/** `reply_request.resume` (DN-12): a request stopped by a daily ceiling starts again the next UTC day. */
export const replyRequestResumeHandler: JobHandler = async ({ db, job }) => {
  const id = (job.payload as { replyRequestId?: string } | null)?.replyRequestId;
  if (id) await resumeReplyRequest(db, id);
};
