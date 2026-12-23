import { describe, test, expect } from 'vite-plus/test'
import { parse } from 'vue/compiler-sfc'

import { buildImportMap, extractIslandComponents, findVClientElements } from './sfc-analysis.ts'

function parseSfc(code: string) {
  return parse(code).descriptor
}

describe('extractIslandComponents', () => {
  test('returns no islands when the component has no template', async () => {
    const islands = await extractIslandComponents(
      '/src/component.vue',
      '<script setup>const message = "hello"</script>',
      async () => '/unused.vue',
    )

    expect(islands).toEqual([])
  })

  test('returns no islands when the template has no v-client components', async () => {
    const islands = await extractIslandComponents(
      '/src/component.vue',
      '<template><main>Static</main></template>',
      async () => '/unused.vue',
    )

    expect(islands).toEqual([])
  })

  test('integrates component analysis with import resolution', async () => {
    const id = '/src/pages/index.vue'
    const resolveCalls: [source: string, importer: string][] = []
    const code = `
      <script setup>
      import Counter from '../components/Counter.vue'
      </script>
      <template>
        <main><Counter v-client:visible /></main>
      </template>
    `

    const islands = await extractIslandComponents(id, code, async (source, importer) => {
      resolveCalls.push([source, importer])
      return '/src/components/Counter.vue?names=default'
    })

    expect(resolveCalls).toEqual([['../components/Counter.vue', id]])
    expect(islands).toEqual([
      {
        tag: 'Counter',
        importInfo: {
          source: '../components/Counter.vue',
          importedName: 'default',
        },
        resolvedPath: '/src/components/Counter.vue',
      },
    ])
  })

  test('preserves island metadata when imports are missing or unresolved', async () => {
    const id = '/src/page.vue'
    const resolveCalls: [source: string, importer: string][] = []
    const code = `
      <script setup>
      import Counter from './Counter.vue'
      </script>
      <template>
        <Counter v-client:load />
        <Unregistered v-client:idle />
      </template>
    `

    const islands = await extractIslandComponents(id, code, async (source, importer) => {
      resolveCalls.push([source, importer])
      return null
    })

    expect(resolveCalls).toEqual([['./Counter.vue', id]])
    expect(islands).toEqual([
      {
        tag: 'Counter',
        importInfo: { source: './Counter.vue', importedName: 'default' },
        resolvedPath: undefined,
      },
      {
        tag: 'Unregistered',
        importInfo: undefined,
        resolvedPath: undefined,
      },
    ])
  })
})

describe('buildImportMap', () => {
  describe('script setup', () => {
    test('extracts .vue imports', () => {
      const descriptor = parseSfc(`
        <script setup>
        import Counter from './Counter.vue'
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('extracts multiple .vue imports', () => {
      const descriptor = parseSfc(`
        <script setup>
        import Counter from './Counter.vue'
        import Header from '../components/Header.vue'
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.size).toBe(2)
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
      expect(map.get('Header')).toEqual({
        source: '../components/Header.vue',
        importedName: 'default',
      })
    })

    test('includes all imports regardless of extension', () => {
      const descriptor = parseSfc(`
        <script setup>
        import { ref } from 'vue'
        import utils from './utils.ts'
        import Counter from './Counter.vue'
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
      expect(map.get('ref')).toEqual({ source: 'vue', importedName: 'ref' })
      expect(map.get('utils')).toEqual({ source: './utils.ts', importedName: 'default' })
    })

    test('returns empty map when no imports', () => {
      const descriptor = parseSfc(`
        <script setup>
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.size).toBe(0)
    })
  })

  describe('script (options API)', () => {
    test('extracts imports with components option', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        export default {
          components: {
            Counter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('supports renamed components', () => {
      const descriptor = parseSfc(`
        <script>
        import OptionsCounter from './OptionsCounter.vue'
        export default {
          components: {
            RenamedCounter: OptionsCounter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.size).toBe(1)
      expect(map.get('RenamedCounter')).toEqual({
        source: './OptionsCounter.vue',
        importedName: 'default',
      })
      expect(map.has('OptionsCounter')).toBe(false)
    })

    test('supports string-literal keys in components', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        export default {
          components: {
            'my-counter': Counter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('my-counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('supports string-literal "components" key', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        export default {
          'components': {
            Counter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('falls back to import names without components option', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        export default {
          name: 'MyPage',
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('falls back to import names without export default', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('supports export default fn({ ... }) pattern', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        import { defineComponent } from 'vue'
        export default defineComponent({
          components: {
            Counter,
          },
        })
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('supports TypeScript lang', () => {
      const descriptor = parseSfc(`
        <script lang="ts">
        import Counter from './Counter.vue'
        export default {
          components: {
            Counter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('supports JSX lang', () => {
      const descriptor = parseSfc(`
        <script lang="jsx">
        import Counter from './Counter.vue'
        export default {
          components: {
            Counter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('supports TSX lang', () => {
      const descriptor = parseSfc(`
        <script lang="tsx">
        import Counter from './Counter.vue'
        export default {
          components: {
            Counter,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })

    test('handles multiple imports with components mapping', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        import Header from './Header.vue'
        export default {
          components: {
            Counter,
            MyHeader: Header,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.size).toBe(2)
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
      expect(map.get('MyHeader')).toEqual({ source: './Header.vue', importedName: 'default' })
    })

    test('ignores components entry referencing unknown import', () => {
      const descriptor = parseSfc(`
        <script>
        import Counter from './Counter.vue'
        export default {
          components: {
            Counter,
            Unknown: SomeOtherComponent,
          },
        }
        </script>
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.size).toBe(1)
      expect(map.get('Counter')).toEqual({ source: './Counter.vue', importedName: 'default' })
    })
  })

  describe('no script', () => {
    test('returns empty map for template-only SFC', () => {
      const descriptor = parseSfc(`
        <template><div /></template>
      `)
      const map = buildImportMap(descriptor, 'test.vue')
      expect(map.size).toBe(0)
    })
  })
})

function parseTemplate(template: string) {
  const descriptor = parseSfc(`<template>${template}</template>`)
  return descriptor.template!.ast!.children
}

describe('findVClientElements', () => {
  test('detects the default load strategy without an argument', () => {
    const children = parseTemplate('<Counter v-client />')

    expect(findVClientElements(children).map((element) => element.tag)).toEqual(['Counter'])
  })

  test('finds element with v-client:load', () => {
    const children = parseTemplate('<Counter v-client:load />')
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('Counter')
  })

  test('finds multiple elements with v-client:load', () => {
    const children = parseTemplate(`
      <Counter v-client:load />
      <Header v-client:load />
    `)
    const results = findVClientElements(children)
    expect(results).toHaveLength(2)
    expect(results.map((r) => r.tag)).toEqual(['Counter', 'Header'])
  })

  test('ignores elements without v-client:load', () => {
    const children = parseTemplate(`
      <Counter />
      <Header v-client:load />
      <Footer />
    `)
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('Header')
  })

  test('finds nested elements with v-client:load', () => {
    const children = parseTemplate(`
      <div>
        <section>
          <Counter v-client:load />
        </section>
      </div>
    `)
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('Counter')
  })

  test('finds deeply nested and top-level elements', () => {
    const children = parseTemplate(`
      <Header v-client:load />
      <div>
        <Counter v-client:load />
      </div>
    `)
    const results = findVClientElements(children)
    expect(results).toHaveLength(2)
    expect(results.map((r) => r.tag)).toEqual(['Header', 'Counter'])
  })

  test('returns empty array when no v-client:load elements', () => {
    const children = parseTemplate(`
      <div>
        <Counter />
        <Header />
      </div>
    `)
    const results = findVClientElements(children)
    expect(results).toHaveLength(0)
  })

  test('returns empty array for empty template', () => {
    const children = parseTemplate('')
    const results = findVClientElements(children)
    expect(results).toHaveLength(0)
  })

  test('ignores directives with different names', () => {
    const children = parseTemplate(`
      <Counter v-if="true" />
      <Header v-client:load />
    `)
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('Header')
  })

  test('finds v-client:load on native HTML elements', () => {
    const children = parseTemplate('<div v-client:load />')
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('div')
  })

  test('finds element with v-client:visible', () => {
    const children = parseTemplate('<Counter v-client:visible />')
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('Counter')
  })

  test('finds element with v-client:idle', () => {
    const children = parseTemplate('<Counter v-client:idle />')
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('Counter')
  })

  test('finds element with v-client:media', () => {
    const children = parseTemplate(`<MobileMenu v-client:media="'(max-width: 768px)'" />`)
    const results = findVClientElements(children)
    expect(results).toHaveLength(1)
    expect(results[0]!.tag).toBe('MobileMenu')
  })
})
