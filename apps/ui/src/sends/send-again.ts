export const SEND_AGAIN_ACK = 'I understand this may post a second comment';

/** The Send again request may go out only after the person ticked the acknowledgement (D19). */
export function sendAgainRequest(acknowledged: boolean): { acknowledgeDuplicate: true } | null {
  return acknowledged ? { acknowledgeDuplicate: true } : null;
}
