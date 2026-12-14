import type { MessageDto } from '@koinos/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from '../api/client.js';
import { ApiClientContext } from '../api/context.js';
import { Item } from './MessageList.js';

const person = { id: 'u', kind: 'user', displayName: 'Asha', simulated: false, actsFor: null };
const message = {
  id: '22222222-2222-4222-8222-222222222222',
  roomId: '11111111-1111-4111-8111-111111111111',
  seq: 1,
  author: person,
  realPrincipalId: 'u',
  body: 'Hello there',
  runId: null,
  replyToId: null,
  viewerCan: { recordDecision: true },
  createdAt: '2026-12-10T10:00:00.000Z',
} as unknown as MessageDto;

function render(grouped: boolean): string {
  return renderToString(
    createElement(
      ApiClientContext.Provider,
      { value: {} as ApiClient },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(Item, { message, grouped }),
      ),
    ),
  );
}

describe('message row layout', () => {
  it('a headed row shows the bold author name, the text and a toolbar with Record decision', () => {
    const html = render(false);
    expect(html).toContain('font-semibold');
    expect(html).toContain('Asha');
    expect(html).toContain('Hello there');
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('Record decision');
    expect(html).not.toContain('sr-only');
  });

  it('a grouped row keeps the author as screen-reader text and drops the header', () => {
    const html = render(true);
    expect(html).toContain('<span class="sr-only">Asha</span>');
    expect(html).not.toContain('font-semibold');
    expect(html).toContain('Hello there');
  });

  it('on touch the toolbar is a bare third column on the first line', () => {
    const html = render(false);
    expect(html).toContain('[@media(hover:none)]:static');
    expect(html).toContain('[@media(hover:none)]:grid-cols-[36px_minmax(0,1fr)_auto]');
    expect(html).toContain('[@media(hover:none)]:col-start-3');
    expect(html).toContain('[@media(hover:none)]:row-start-1');
    expect(html).toContain('[@media(hover:none)]:bg-transparent');
    expect(html).toContain('[@media(hover:none)]:shadow-none');
  });

  it('only the body is a paragraph (the skeleton e2e reads message paragraphs)', () => {
    expect(render(true).match(/<p[ >]/g)).toHaveLength(1);
    expect(render(false).match(/<p[ >]/g)).toHaveLength(1);
  });
});
