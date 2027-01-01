import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['_site/**', '.build/**', '.benchmarks/**', '.lighthouse/**', 'playwright-report/**', 'test-results/**', 'applications/**', '.private/**', 'vacancies/**', 'dist/**'] },
    js.configs.recommended,
    {
        files: ['**/*.{js,mjs}'],
        languageOptions: { globals: globals.node },
        rules: {
            eqeqeq: ['error', 'always', { null: 'ignore' }],
            'no-var': 'error',
            'prefer-const': 'error',
            'no-eval': 'error',
            'no-implied-eval': 'error',
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
            'preserve-caught-error': 'off',
        },
    },
    { files: ['**/*.js'], languageOptions: { sourceType: 'commonjs' } },
    {
        files: ['assets/js/**/*.js', 'academy/app.js', 'academy/engine.js', 'academy/data/*.js', 'scripts/build-pdfs.js', 'tests/**/*.js'],
        languageOptions: { globals: globals.browser },
    },
];
