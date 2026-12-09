import js from '@eslint/js';
import importPlugin from 'eslint-plugin-import';
import tseslint from 'typescript-eslint';

// Register workspace dependencies here alongside design §5.3.
const packageDependencies = {
  'client-acp': ['shared'],
  contracts: [],
  companion: ['contracts'],
  core: ['contracts', 'shared'],
  db: ['contracts', 'shared'],
  'media-gateway': ['contracts'],
  memory: ['contracts'],
  otel: [],
  redis: ['contracts', 'shared'],
  shared: ['contracts'],
};
const dependencyZones = Object.entries(packageDependencies).map(([name, allowed]) => ({
  target: `./packages/${name}`,
  from: [
    './apps',
    ...Object.keys(packageDependencies)
      .filter(
        (other) =>
          other !== name && !allowed.includes(other) && !(name === 'db' && other === 'memory'),
      )
      .map((other) => `./packages/${other}`),
  ],
  message: 'Follow the workspace dependency graph (design §5.3).',
}));

// The PG retrieval suite shares the plain memory benchmark dataset.
dependencyZones.push(
  { target: './packages/db/src', from: ['./packages/memory'], message: 'Use contracts.' },
  {
    target: './packages/db/test',
    from: ['./packages/memory'],
    except: ['./test/eval/fixtures.ts'],
    message: 'Only the shared memory benchmark dataset is allowed.',
  },
);

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'ref/**', '**/scripts/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { import: importPlugin },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          project: ['./packages/*/tsconfig.json', './apps/*/tsconfig.json'],
        },
      },
    },
    rules: {
      'import/no-restricted-paths': ['error', { zones: dependencyZones }],
      'import/no-cycle': ['error', { maxDepth: 5 }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-empty-object-type': 'off',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
