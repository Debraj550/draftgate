import js from '@eslint/js'
import hooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/dist/**', 'examples/**', 'scripts/**'] },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // `const { gone: _, ...rest }` is how to copy an object without one key.
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_$' }],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },
  // expect.stringContaining() and friends are typed as any.
  { files: ['**/test/**'], rules: { '@typescript-eslint/no-unsafe-assignment': 'off' } },
  { files: ['apps/web/**/*.tsx'], ...hooks.configs.flat.recommended },
)
