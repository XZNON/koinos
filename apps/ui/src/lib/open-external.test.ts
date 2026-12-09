import { describe, expect, it, vi } from 'vitest';
import { externalLinkProps } from './open-external.js';

describe('external links', () => {
  it('standalone opens a new tab without opener access', () => {
    expect(externalLinkProps('https://x.atlassian.net/browse/CKO-1', null)).toEqual({
      href: 'https://x.atlassian.net/browse/CKO-1',
      target: '_blank',
      rel: 'noopener noreferrer',
    });
  });

  it('Forge routes the click to router.open and cancels the default', () => {
    const open = vi.fn();
    const props = externalLinkProps('https://x.atlassian.net/browse/CKO-1', open);
    expect(props.target).toBeUndefined();
    const preventDefault = vi.fn();
    props.onClick?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith('https://x.atlassian.net/browse/CKO-1');
  });
});
