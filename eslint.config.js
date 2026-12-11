import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  // Not our code, or not code at all.
  { ignores: ['dist/', 'node_modules/', 'worklog/', 'transcripts/', 'simulator/'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  { files: ['src/web/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
);
