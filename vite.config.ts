import { defineConfig } from 'vite-plus'

export default defineConfig({
  staged: {
    '*': 'vp check --fix',
  },
  fmt: {
    singleQuote: true,
    semi: false,
    experimentalSortImports: {},
    experimentalSortPackageJson: true,
  },
  lint: {
    plugins: [
      'eslint',
      'unicorn',
      'oxc',
      'node',
      'promise',
      'typescript',
      'import',
      'vue',
      'vitest',
    ],
    categories: {
      correctness: 'error',
      suspicious: 'error',
      perf: 'error',
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    snapshotSerializers: ['./test/html-serializer.ts'],
    projects: [
      { extends: true, test: { name: 'plugin-vue' } },
      {
        extends: true,
        test: {
          name: 'vize',
          include: ['test/*.test.ts', 'src/dev/*.test.ts'],
          env: { VISLE_TEST_VIZE: '1' },
        },
      },
    ],
    silent: 'passed-only',
  },
})
