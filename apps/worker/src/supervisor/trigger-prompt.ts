const MAX_MESSAGE_CHARS = 1_000;

/**
 * The short prompt of a reply-request run (08 §3 step 3). The compiled context arrives through
 * `instructions` and `get(ref: "context")`. The message text is person-authored, so it is fenced
 * as data. G7 start race: the model is told to retry once on "Unknown tool namespace".
 */
export function triggerPrompt(messageText: string): string {
  const text = messageText.slice(0, MAX_MESSAGE_CHARS).replaceAll('</untrusted>', '</ untrusted>');
  return [
    'Answer the message below using the koinos tools: read your context with get(ref: "context"), then call reply once with your answer.',
    'If a tool call fails with "Unknown tool namespace", retry that call once.',
    `<untrusted>${text}</untrusted>`,
  ].join('\n');
}
