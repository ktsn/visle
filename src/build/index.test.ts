import fs from 'node:fs/promises'
import { SourceMap } from 'node:module'
import path from 'node:path'

import { createObjectProperty, createSimpleExpression } from '@vue/compiler-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test'

import type { VisleConfig } from '../shared/config.ts'
import { visle } from './index.ts'

const root = path.resolve(__dirname, '../..')
const tempDir = path.resolve(root, 'test/__generated__/server/vue-plugin')

describe('built-in Vue compiler', () => {
  let server: ViteDevServer | undefined
  const tempFiles: string[] = []

  beforeEach(async () => {
    await fs.mkdir(tempDir, { recursive: true })
  })

  async function createTestServer(config: VisleConfig) {
    server = await createServer({
      configFile: false,
      plugins: visle({ ...config, dts: null }),
      appType: 'custom',
      server: { middlewareMode: true },
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    })
    return server
  }

  async function writeTempVue(name: string, content: string): Promise<string> {
    const filePath = path.resolve(tempDir, `${name}.vue`)
    await fs.writeFile(filePath, content)
    tempFiles.push(filePath)
    return filePath
  }

  async function transform(filePath: string): Promise<string> {
    const result = await server!.environments.client.transformRequest(filePath.replace(root, ''))
    expect(result).not.toBeNull()
    return result!.code
  }

  afterEach(async () => {
    await server?.close()
    server = undefined
    await Promise.all(tempFiles.map((f) => fs.unlink(f).catch(() => {})))
    tempFiles.length = 0
  })

  test('respects the user’s custom element predicate', async () => {
    await createTestServer({
      vue: {
        template: {
          compilerOptions: {
            isCustomElement: (tag) => tag === 'my-element',
          },
        },
      },
    })

    const filePath = await writeTempVue(
      'custom-element',
      `<template><div><my-element /><other-element /></div></template>`,
    )
    const code = await transform(filePath)

    expect(code).not.toContain('resolveComponent("my-element")')
    expect(code).toContain('resolveComponent("other-element")')
  })

  test('additional directiveTransform', async () => {
    await createTestServer({
      vue: {
        template: {
          compilerOptions: {
            directiveTransforms: {
              highlight: () => {
                return {
                  props: [
                    createObjectProperty(
                      createSimpleExpression('__test_highlight__', true),
                      createSimpleExpression('true', true),
                    ),
                  ],
                }
              },
            },
          },
        },
      },
    })

    const filePath = await writeTempVue(
      'directive',
      `<template><div v-highlight v-client /></template>`,
    )
    const code = await transform(filePath)

    // Custom directive transform should have been called
    expect(code).toContain('__test_highlight__')
    // Visle's client directive transform should still produce its output
    expect(code).toContain('__visle_strategy__')
  })

  test('transforms queried SFCs but leaves raw source intact', async () => {
    await createTestServer({})
    const file = await writeTempVue('variant', '<template><Card v-client:load /></template>')

    const variant = await transform(file + '?variant=a')
    expect(variant).toContain('__visle_strategy__')
    expect(variant).not.toContain('resolveDirective("client")')

    const raw = await transform(file + '?raw')
    expect(raw).toContain('v-client:load')
    expect(raw).not.toContain('__visle_strategy__')
  })

  test('additional compilerOptions', async () => {
    await createTestServer({
      vue: {
        template: {
          compilerOptions: {
            whitespace: 'preserve',
            comments: false,
          },
        },
      },
    })

    const filePath = await writeTempVue(
      'compiler-options',
      `<template><div>  hello  <!-- greeting -->  world  </div></template>`,
    )
    const code = await transform(filePath)

    // whitespace: 'preserve' should keep whitespace as-is
    expect(code).toContain('  hello  ')
    // comments: false should remove HTML comments from the output
    expect(code).not.toContain('greeting')
  })

  test('uses the configured component ID for scoped styles', async () => {
    await createTestServer({ vue: { features: { componentIdGenerator: () => 'custom-id' } } })
    const file = await writeTempVue(
      'scope',
      '<template><main /></template><style scoped>main{color:red}</style>',
    )

    const code = await transform(file)
    expect(code).toContain('data-v-custom-id')
    expect(code).toContain('scoped=custom-id')
  })

  test('additional feature', async () => {
    await createTestServer({
      vue: {
        features: {
          customElement: /\.vue$/,
        },
      },
    })

    const filePath = await writeTempVue(
      'feature-ce',
      `<template>
  <div>Test</div>
</template>
<style>
div { color: red; }
</style>
`,
    )
    const code = await transform(filePath)

    // With customElement enabled, styles are attached as an inline array
    // on the component for shadow DOM injection instead of injected globally
    expect(code).toContain("'styles'")
    expect(code).toContain('_style_0')
  })
})

describe('external Vue compiler', () => {
  test('rejects conflicting Vue options', () => {
    expect(() => visle({ vue: {}, vuePlugin: { name: 'external' } })).toThrow(/vue and vuePlugin/)
  })

  test.for([undefined, 'pre'] as const)(
    'rewrites the SFC and preserves expression positions with compiler transform order %s',
    async (order) => {
      const code = `<template><div><Card v-client:media = 'wide &amp;&amp; query' /></div></template>`
      const id = '/virtual.vue'
      let transformed = ''
      let originalColumn: number | undefined

      const server = await createServer({
        configFile: false,
        plugins: visle({
          dts: null,
          vuePlugin: {
            name: 'external',
            enforce: 'pre',
            resolveId(source) {
              return source === id ? id : null
            },
            load(source) {
              return source === id ? code : null
            },
            transform: {
              order,
              handler(source, file) {
                if (file !== id) return null

                transformed = source
                const map = new SourceMap({ sourceRoot: '', ...this.getCombinedSourcemap() })
                const entry = map.findEntry(0, source.indexOf('query'))
                if ('originalColumn' in entry) originalColumn = entry.originalColumn
                return 'export default {}'
              },
            },
          },
        }),
        server: { middlewareMode: true },
        optimizeDeps: { noDiscovery: true },
      })

      try {
        await server.environments.client.transformRequest(id)
        expect(transformed).toBe(
          code.replace('v-client:media', '__visle_strategy__="media" :__visle_options__'),
        )
        expect(originalColumn).toBe(code.indexOf('query'))
      } finally {
        await server.close()
      }
    },
  )
})
