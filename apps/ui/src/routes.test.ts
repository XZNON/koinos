import { describe, expect, it } from 'vitest';
import { appRoutes } from './routes.js';

const STANDALONE_ONLY = ['/login', '/invite', '/reset', '/link'];
const paths = (target: 'standalone' | 'forge') =>
  appRoutes(target).flatMap((route) => [route.path, ...(route.children ?? []).map((c) => c.path)]);

describe('route tables', () => {
  it('the Forge table has no login, invite, reset or link screen', () => {
    const forge = paths('forge');
    for (const path of STANDALONE_ONLY) expect(forge).not.toContain(path);
    expect(forge).toContain('/home');
    expect(forge).toContain('/settings');
    expect(forge).toContain('/rooms/:roomId');
    expect(forge).toContain('/tasks/:taskId');
    expect(forge).toContain('/handoffs/:handoffId');
  });

  it('both tables serve the Help center', () => {
    for (const target of ['standalone', 'forge'] as const) {
      expect(paths(target)).toEqual(expect.arrayContaining(['/help', '/help/:topic']));
    }
  });

  it('the standalone table keeps the sign-in screens', () => {
    const standalone = paths('standalone');
    expect(standalone).toContain('/login');
    expect(standalone).toContain('/invite');
    expect(standalone).toContain('/link');
  });

  it('does not leak the flag into the router config', () => {
    for (const route of appRoutes('standalone')) expect(route).not.toHaveProperty('standaloneOnly');
  });
});
