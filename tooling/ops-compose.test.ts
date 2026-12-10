import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Svc {
  ports?: string[];
  networks?: string[];
  image?: string;
  volumes?: string[];
  healthcheck?: { test: string[] };
  cap_drop?: string[];
  security_opt?: string[];
}
type Name = 'web' | 'worker' | 'postgres' | 'caddy';
interface Doc {
  services: Partial<Record<Name, Svc>>;
  networks: { internal: { internal?: boolean } };
}

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
// Compose tags such as `!override` are not YAML core; the plain value is what the assertions read.
const yaml = (rel: string): Doc => parse(read(rel), { logLevel: 'error' }) as Doc;

const base = yaml('ops/compose.yaml');
const overlays = ['compose.local.yaml', 'compose.fake-provider.yaml', 'compose.tunnel.yaml'].map(
  (f) => [f, yaml(`ops/${f}`)] as const,
);

describe('ops/compose.yaml (unit)', () => {
  it('INV-27 worker joins only internal, and internal is internal: true', () => {
    expect(base.services.worker!.networks).toEqual(['internal']);
    expect(base.networks.internal.internal).toBe(true);
  });

  it('postgres and web publish no ports; only caddy publishes ports', () => {
    for (const [name, svc] of Object.entries<Svc>(base.services)) {
      if (name === 'caddy') expect(svc.ports).toBeDefined();
      else expect(svc.ports, name).toBeUndefined();
    }
  });

  it('every image: is pinned by sha256 digest', () => {
    for (const [name, svc] of Object.entries<Svc>(base.services)) {
      if (svc.image) expect(svc.image, name).toMatch(/@sha256:[0-9a-f]{64}$/);
    }
  });

  it('every FROM of the two Dockerfiles is pinned by sha256 digest', () => {
    for (const f of ['ops/web.Dockerfile', 'ops/worker.Dockerfile']) {
      const froms = read(f)
        .split('\n')
        .filter((l) => /^FROM /.test(l));
      expect(froms.length).toBeGreaterThan(0);
      for (const l of froms) expect(l, f).toMatch(/@sha256:[0-9a-f]{64}/);
    }
  });

  it('worker drops all capabilities and sets no-new-privileges', () => {
    expect(base.services.worker!.cap_drop).toEqual(['ALL']);
    expect(base.services.worker!.security_opt).toContain('no-new-privileges:true');
  });

  it('web, worker and postgres have healthchecks', () => {
    for (const s of ['web', 'worker', 'postgres']) {
      expect(base.services[s as Name]!.healthcheck?.test, s).toBeDefined();
    }
  });

  it('the worker healthcheck runs a file the worker build produces', () => {
    const test = base.services.worker!.healthcheck?.test ?? [];
    expect(test).toContain('dist/healthcheck.js');
    expect(existsSync(new URL('../apps/worker/src/healthcheck.ts', import.meta.url))).toBe(true);
  });

  it('the web image puts koinos on PATH and marks the entry executable', () => {
    const d = read('ops/web.Dockerfile');
    expect(d).toMatch(/ln -s[^\n]*apps\/web\/dist\/cli\/main\.js[^\n]*\/usr\/local\/bin\/koinos/);
    expect(d).toMatch(/chmod \+x[^\n]*apps\/web\/dist\/cli\/main\.js/);
  });
});

describe('compose overlays (unit)', () => {
  it('the tunnel overlay publishes caddy only on 127.0.0.1', () => {
    const ports = yaml('ops/compose.tunnel.yaml').services.caddy?.ports ?? [];
    expect(ports.length).toBeGreaterThan(0);
    for (const p of ports) expect(p).toMatch(/^127\.0\.0\.1:/);
  });

  it('the tunnel overlay mounts the tunnel Caddyfile', () => {
    const vols = yaml('ops/compose.tunnel.yaml').services.caddy?.volumes ?? [];
    expect(vols.some((v) => v.startsWith('./Caddyfile.tunnel:/etc/caddy/Caddyfile'))).toBe(true);
  });

  it('INV-27 no overlay adds a network or a published port to worker', () => {
    for (const [name, o] of overlays) {
      expect(o.services.worker?.networks, name).toBeUndefined();
      expect(o.services.worker?.ports, name).toBeUndefined();
    }
  });

  it('no overlay publishes a port for postgres', () => {
    for (const [name, o] of overlays) expect(o.services.postgres?.ports, name).toBeUndefined();
  });
});

describe('Caddyfiles (unit)', () => {
  for (const f of ['ops/Caddyfile', 'ops/Caddyfile.tunnel']) {
    it(`${f} answers /gateway/* with 404 before reverse_proxy`, () => {
      const text = read(f);
      const respond = text.indexOf('respond @gw 404');
      const proxy = text.indexOf('reverse_proxy web:3000');
      expect(text).toMatch(/@gw path \/gateway\/\*/);
      expect(respond).toBeGreaterThan(-1);
      expect(proxy).toBeGreaterThan(respond);
    });
  }

  it('the tunnel Caddyfile serves plain HTTP and trusts only private ranges', () => {
    const text = read('ops/Caddyfile.tunnel');
    expect(text).toMatch(/^\s*:80 \{/m);
    expect(text).toMatch(/trusted_proxies static private_ranges/);
    expect(text).toMatch(/auto_https off/);
  });
});
