/**
 * Borrowed from Nuxt
 * https://github.com/nuxt/nuxt/blob/b74d41e150f173ae613b17dfbc15ab6e890ca19d/packages/vite/src/plugins/dev-ssr-css.ts
 */

import type { Plugin } from 'vite'

import { isCSS } from '../../shared/module-id.js'

/**
 * Development-only plugin that removes server-rendered `<link>` style tags
 * when Vite's HMR injects the corresponding `<style>` tags,
 * preventing duplicate styles during development.
 */
export function devStyleSSRPlugin(): Plugin {
  return {
    name: 'visle:dev-style-ssr',
    apply: 'serve',
    enforce: 'post',

    transform(code, id) {
      if (!isCSS(id) || !code.includes('import.meta.hot')) {
        return null
      }

      // Compare the actual client request with SSR links, including base and origin.
      return `${code}
{
  const styleUrl = new URL(import.meta.url)
  styleUrl.searchParams.delete('t')
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    if (!URL.canParse(link.href)) continue
    const href = new URL(link.href)
    href.searchParams.delete('t')
    if (href.href === styleUrl.href) link.remove()
  }
}`
    },
  }
}
