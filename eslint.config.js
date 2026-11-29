// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const layer = (names) => `(^|/)(${names.join('|')})(/|$)`;

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'node_modules/', '.pnpm-store/', 'data/'] },

  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },

  // stdout is the MCP stdio channel: no console in src/ (05-security §5).
  {
    files: ['src/**/*.ts'],
    rules: { 'no-console': 'error' },
  },

  // Layer guards (01-architecture §1, rules 1–2).
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            'better-sqlite3',
            'pino',
            'node:fs',
            'node:fs/promises',
            'node:http',
            'node:https',
            'node:net',
            'node:child_process',
          ].map((name) => ({ name, message: 'domain/ is pure: no I/O.' })),
          patterns: [
            {
              regex: layer(['application', 'infrastructure', 'mcp']),
              message: 'domain/ must not import application/, infrastructure/ or mcp/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: layer(['infrastructure', 'mcp']),
              message:
                'application/ must not import infrastructure/ or mcp/; depend on ports instead.',
            },
          ],
        },
      ],
    },
  },

  // Plain JS config files are not part of the TS project.
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
