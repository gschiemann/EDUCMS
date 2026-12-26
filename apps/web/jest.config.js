/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src'],
  moduleNameMapper: {
    // Layout CSS is verified by real-browser tests; Jest has no CSS loader.
    '\\.css$': '<rootDir>/test-mocks/style.ts',
    '^@/(.*)$': '<rootDir>/src/$1',
    // next-intl is ESM-only; without this every suite that transitively
    // imports it fails to load ("Unexpected token 'export'") — which silently
    // buried 22 suites between the 2026-07-22 i18n wave and 2026-08-03. The
    // mock resolves the real en.json so text assertions keep working.
    '^next-intl$': '<rootDir>/test-mocks/next-intl.tsx',
  },
  transform: {
    '^.+\\.(ts|tsx)$': ['ts-jest', {
      tsconfig: {
        jsx: 'react-jsx',
        esModuleInterop: true,
        module: 'commonjs',
        target: 'es2020',
        moduleResolution: 'node',
        skipLibCheck: true,
      },
    }],
  },
  // jest-dom matchers must be registered after the test framework initializes.
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testMatch: ['**/__tests__/**/*.test.(ts|tsx)'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
};
