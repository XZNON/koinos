import { describe, expect, it } from 'vitest';
import { closeLink, noLink, showLink } from './once-link.js';

describe('once link (DN-1)', () => {
  it('holds the link until the dialog closes', () => {
    const open = showLink('Invitation', 'http://x/invite#t');
    expect(open.link).toBe('http://x/invite#t');
    expect(closeLink(open)).toEqual(noLink);
    expect(JSON.stringify(closeLink(open))).not.toContain('invite#t');
  });
  it('shows nothing when the response carried no link (a replay)', () => {
    expect(showLink('Invitation', undefined)).toEqual(noLink);
  });
});
