// INV-28 (D20): a model provider or model name may appear only in packages/gateway and config/.
// This flat-config block bans those names in string and template literals everywhere else.
// Used by eslint.config.js and exercised by provider-names.test.ts.

/** Provider and model names in use (word match, case-insensitive). Extend when a provider is added. */
export const PROVIDER_NAMES = ['subq', 'openrouter', 'savant', 'snap'];

const PATTERN = `/\\b(${PROVIDER_NAMES.join('|')})\\b/i`;

const MESSAGE =
  'Provider and model names may appear only in packages/gateway and config/ (INV-28). Name a route, never a provider.';

/** Flat-config blocks: the rule is on for every source file, off for the gateway package. */
export function providerNameConfigs() {
  return [
    {
      files: ['**/*.{js,mjs,ts,tsx}'],
      ignores: ['packages/gateway/**', 'tooling/**', 'eslint.config.js', '.claude/**'],
      rules: {
        'no-restricted-syntax': [
          'error',
          { selector: `Literal[value=${PATTERN}]`, message: MESSAGE },
          { selector: `TemplateElement[value.raw=${PATTERN}]`, message: MESSAGE },
        ],
      },
    },
  ];
}
