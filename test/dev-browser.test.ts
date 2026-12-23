import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'

import { vize } from '@vizejs/vite-plugin'
import { chromium } from 'playwright'
import { expect, onTestFinished, test, vi } from 'vite-plus/test'

import { visle } from '../src/build/index.ts'
import { createDevLoader } from '../src/dev/index.ts'
import { createRender } from '../src/server/render.ts'
import { useVize } from './compiler.ts'
import { createTmpDir, removeTmpDir } from './utils.ts'

test('uses scoped CSS before JS and replaces only hydrated links under a dev base', async () => {
  const root = await createTmpDir('dev-browser')
  onTestFinished(() => removeTmpDir('dev-browser'))

  await fs.mkdir(path.join(root, 'pages'))
  await fs.writeFile(
    path.join(root, 'pages/index.vue'),
    `<script setup>
import Counter from '../Counter.vue'
</script>
<template><main><Counter v-client:load /></main></template>
<style scoped>main { padding: 13px }</style>`,
  )
  await fs.writeFile(
    path.join(root, 'Counter.vue'),
    `<script setup>
import { ref } from 'vue'
const count = ref(0)
</script>
<template><my-element><button @click="count++">{{ count }}</button></my-element></template>
<style scoped>button { color: red }</style>`,
  )

  const server = http.createServer()
  const app = http.createServer()
  onTestFinished(() => {
    app.close()
    server.close()
  })

  const origin = await listen(server)
  const customElement = 'my-element'
  const isCustomElement = (tag: string) => tag === customElement
  const compiler = useVize
    ? { vuePlugin: vize({ customElements: [customElement] }) }
    : { vue: { template: { compilerOptions: { isCustomElement } } } }

  const loader = createDevLoader({
    configFile: false,
    root,
    cacheDir: '.vite',
    base: '/base/',
    server: { origin, hmr: { server }, fs: { allow: [process.cwd()] } },
    plugins: [visle({ entryDir: 'pages', dts: null, ...compiler })],
    resolve: { alias: { 'visle/internal': path.resolve('src/server/internal.ts') } },
  })
  onTestFinished(() => loader.close())

  const browser = await chromium.launch()
  onTestFinished(() => browser.close())

  const gate = once(server, 'hydrate')

  onTestFinished(() => {
    server.emit('hydrate')
  })

  const warn = vi.spyOn(console, 'warn')
  onTestFinished(() => warn.mockRestore())

  const html = await createRender({ loader })('index')
  expect(warn).not.toHaveBeenCalled()

  server.on('request', loader.middleware)
  app.on('request', (_req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<link rel="stylesheet">' + html)
  })
  const appOrigin = await listen(app)

  const page = await browser.newPage()
  const issues: string[] = []
  page.on('pageerror', (error) => issues.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'warning' || message.type() === 'error') issues.push(message.text())
  })

  page.setDefaultTimeout(10_000)
  await page.route('**/@visle/bootstrap', async (route) => {
    await gate
    await route.continue()
  })
  await page.goto(appOrigin, { waitUntil: 'domcontentloaded' })
  const button = page.locator('vue-island[entry] my-element').getByRole('button')
  expect(await button.textContent()).toBe('0')
  const links = page.locator('link[rel="stylesheet"][href]')
  await page.waitForFunction(() => document.styleSheets.length === 2)
  expect(await links.count()).toBe(2)
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 0, 0)')

  server.emit('hydrate')
  await page.waitForFunction(() => '_vnode' in document.querySelector('vue-island')!)
  await button.click()
  expect(await button.textContent()).toBe('1')
  expect(await links.count()).toBe(1)
  expect(await page.locator('main').evaluate((el) => getComputedStyle(el).paddingTop)).toBe('13px')
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 0, 0)')
  expect(issues).toEqual([])
}, 30_000)

async function listen(server: http.Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing TCP address')

  return `http://127.0.0.1:${address.port}`
}
