// Import boundaries of 02 (Package layout and import direction), as ESLint flat-config blocks.
// Used by eslint.config.js and exercised by lint-boundaries.test.ts.
import { createNodeResolver } from 'eslint-plugin-import-x';

/** Where each workspace package lives. Package names are `@koinos/<key>`. */
export const LOCATIONS = {
  contracts: 'packages/contracts',
  db: 'packages/db',
  core: 'packages/core',
  gateway: 'packages/gateway',
  connectors: 'packages/connectors',
  mcp: 'packages/mcp',
  testkit: 'packages/testkit',
  web: 'apps/web',
  worker: 'apps/worker',
  ui: 'apps/ui',
  forge: 'apps/forge',
};

/** 02 "Allowed imports": anything not listed is forbidden. testkit may import everything. */
export const ALLOWED = {
  contracts: [],
  db: ['contracts'],
  core: ['contracts', 'db'],
  gateway: ['contracts', 'db'],
  connectors: ['contracts'],
  mcp: ['contracts', 'core'],
  web: ['contracts', 'db', 'core', 'gateway', 'connectors', 'mcp'],
  worker: ['contracts', 'db', 'core'],
  ui: ['contracts'],
  forge: ['contracts'],
  testkit: Object.keys(LOCATIONS),
};

/** INV-11: these parts of core must not import judgments. */
export const JUDGMENT_FREE_CORE_DIRS = [
  'authz',
  'sends',
  'tasks',
  'handoffs',
  'feed',
  'decisions',
  'watcher',
];

export const TEST_FILES = ['**/*.test.ts', '**/*.int.test.ts', '**/*.spec.ts'];

/** Resolver that finds workspace sources (`source` condition) and `.js` specifiers of `.ts` files. */
export function resolverSettings() {
  return {
    'import-x/resolver-next': [
      createNodeResolver({
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        extensionAlias: { '.js': ['.ts', '.tsx', '.js'], '.mjs': ['.mts', '.mjs'] },
        conditionNames: ['source', 'import', 'require', 'default'],
        mainFields: ['module', 'main'],
      }),
    ],
  };
}

function importPatterns(names, message) {
  return names.map((name) => ({
    group: [`@koinos/${name}`, `@koinos/${name}/*`],
    message,
  }));
}

function blockFor(basePath, files, denied, extraZones, ignores) {
  const zones = [
    ...denied.map((name) => ({
      target: `./${files.dir}`,
      from: `./${LOCATIONS[name]}`,
      message: `${files.label} must not import ${name} (02 allowed imports)`,
    })),
    ...extraZones,
  ];
  return {
    files: [`${files.dir}/**/*.{ts,tsx}`],
    ...(ignores ? { ignores } : {}),
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: importPatterns(
            denied,
            `${files.label} must not import this package (02 allowed imports)`,
          ),
        },
      ],
      ...(zones.length > 0
        ? { 'import-x/no-restricted-paths': ['error', { basePath, zones }] }
        : {}),
    },
  };
}

/**
 * Flat-config blocks that enforce the import table, the testkit rule and INV-11.
 * `basePath` is the repository root (absolute) against which zone paths are resolved.
 */
export function boundaryConfigs(basePath) {
  const blocks = [];
  const all = Object.keys(LOCATIONS);

  for (const [scope, allowed] of Object.entries(ALLOWED)) {
    const dir = LOCATIONS[scope];
    const deniedAll = all.filter((n) => n !== scope && !allowed.includes(n));
    const deniedProd = deniedAll; // testkit is in the list unless the scope is testkit itself
    const deniedTests = deniedAll.filter((n) => n !== 'testkit');
    const files = { dir, label: dir };

    const judgmentZones =
      scope === 'core'
        ? JUDGMENT_FREE_CORE_DIRS.map((d) => ({
            target: `./packages/core/src/${d}`,
            from: './packages/core/src/judgments',
            message: `core/${d} must not import core/judgments (INV-11)`,
          }))
        : [];

    // Production files: testkit is forbidden unless this is testkit itself.
    blocks.push(blockFor(basePath, files, deniedProd, judgmentZones, TEST_FILES));
    // Test files: testkit is allowed, the rest of the table still applies.
    blocks.push({
      ...blockFor(basePath, files, deniedTests, judgmentZones),
      files: TEST_FILES.map((g) => `${dir}/${g}`),
    });
  }

  // Everything outside the packages (tooling, scripts, e2e): testkit only from tests.
  const scoped = Object.values(LOCATIONS);
  blocks.push({
    files: ['**/*.{ts,tsx}'],
    ignores: [...scoped.map((d) => `${d}/**`), ...TEST_FILES, 'e2e/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: importPatterns(['testkit'], 'testkit may be imported only from test files') },
      ],
    },
  });
  return blocks;
}
