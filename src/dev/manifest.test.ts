import fs from 'node:fs'
import path from 'node:path'

import { createServer, type ViteDevServer } from 'vite'
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test'

import { compilerOptions, normalizeStyleUrl } from '../../test/compiler.ts'
import { visle } from '../build/index.ts'
import { islandsBootstrapPath, viteDevClientPath } from '../shared/entry.ts'
import { getServerEnvironment } from './index.ts'
import { createDevManifest } from './manifest.ts'

const generatedDir = path.resolve(import.meta.dirname, '../../test/__generated__/dev')

let root: string

beforeEach(() => {
  fs.mkdirSync(generatedDir, { recursive: true })
  root = fs.mkdtempSync(path.join(generatedDir, 'manifest-'))
  fs.mkdirSync(path.join(root, 'src/pages'), { recursive: true })
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('createDevManifest', () => {
  let server: ViteDevServer | undefined

  afterEach(async () => {
    await server?.close()
    server = undefined
  })

  async function createTestServer(options: { base?: string; serverOrigin?: string } = {}) {
    server = await createServer({
      configFile: false,
      root,
      cacheDir: '.vite',
      base: options.base ?? '/',
      plugins: [visle(compilerOptions())],
      appType: 'custom',
      server: {
        middlewareMode: true,
        origin: options.serverOrigin,
      },
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    })
    return server
  }

  async function entryManifest(
    relativePath: string,
    options: { base?: string; serverOrigin?: string } = {},
  ) {
    const filePath = path.join(root, 'src/pages', relativePath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, '<template><div /></template>\n<style>.page { color: red }</style>')
    const activeServer = await createTestServer(options)
    await getServerEnvironment(activeServer).runner.import(filePath)
    return createDevManifest(activeServer)
  }

  test('returns the Vite development client without the islands bootstrap', async () => {
    const manifest = createDevManifest(await createTestServer())

    await expect(manifest.getBootstrapJsIds(false)).resolves.toEqual([viteDevClientPath])
  })

  test('returns the Vite development client and islands bootstrap for an island page', async () => {
    const manifest = createDevManifest(await createTestServer())

    await expect(manifest.getBootstrapJsIds(true)).resolves.toEqual([
      viteDevClientPath,
      islandsBootstrapPath,
    ])
  })

  test('returns source paths for client imports', async () => {
    const manifest = createDevManifest(await createTestServer())

    await expect(manifest.getClientImportId('src/pages/foo.vue')).resolves.toBe(
      '/src/pages/foo.vue',
    )
  })

  test('returns styles discovered from the entry component', async () => {
    const manifest = await entryManifest('nested/index.vue')

    expect((await manifest.getEntryCssIds('nested/index')).map(normalizeStyleUrl)).toEqual([
      '/src/pages/nested/index.vue?vue&type=style&index=0&lang.css',
    ])
  })

  test('applies the configured base path to development assets', async () => {
    const manifest = await entryManifest('foo.vue', { base: 'https://example.com/prefix' })

    expect((await manifest.getEntryCssIds('foo')).map(normalizeStyleUrl)).toEqual([
      '/prefix/src/pages/foo.vue?vue&type=style&index=0&lang.css',
    ])
  })

  test('applies the configured dev server origin to development assets', async () => {
    const manifest = await entryManifest('foo.vue', { serverOrigin: 'http://localhost:3000' })

    expect((await manifest.getEntryCssIds('foo')).map(normalizeStyleUrl)).toEqual([
      'http://localhost:3000/src/pages/foo.vue?vue&type=style&index=0&lang.css',
    ])
  })

  test('applies the configured base and origin to the Vite development client', async () => {
    const manifest = createDevManifest(
      await createTestServer({
        base: '/prefix/',
        serverOrigin: 'http://localhost:3000',
      }),
    )

    await expect(manifest.getBootstrapJsIds(false)).resolves.toEqual([
      'http://localhost:3000/prefix/@vite/client',
    ])
  })
})
