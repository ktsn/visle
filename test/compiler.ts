import { vize } from '@vizejs/vite-plugin'

import type { VisleConfig } from '../src/build/index.ts'

export const useVize = process.env.VISLE_TEST_VIZE === '1'

export function compilerOptions(include?: RegExp[]): VisleConfig {
  if (useVize) return { vuePlugin: vize({ include }) }

  return include ? { vue: { include } } : {}
}

// Compare the same block, index, scope and CSS module mode across compiler URL formats.
export function normalizeStyleUrl(value: string): string {
  return value.replace(
    /(\.vue\.__vize_style_(\d+)(\.module)?\.css|\.css)\?vue=&type=style&index=(\d+)(&scoped=data-v-([\da-f]+))?&lang=css(&module=)?&vize-file=[^"&\s]+(&lang\.css)?/g,
    (url, file, block, module, index, _, scope, moduleQuery, external) => {
      if (block !== undefined && (block !== index || !!module !== !!moduleQuery)) return url

      const src = external ? '&src=' + (scope || 'true') : ''
      const scoped = scope ? '&scoped=' + scope : ''
      return (
        (external ? file : '.vue') +
        '?vue&type=style&index=' +
        index +
        src +
        scoped +
        '&lang' +
        (module || '') +
        '.css'
      )
    },
  )
}
