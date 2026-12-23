import MagicString from 'magic-string'
import type { Plugin } from 'vite'
import { parse } from 'vue/compiler-sfc'

import { hasEntryExt, parseId } from '../paths.js'
import { findVClientElements, isClientDirective } from '../sfc-analysis.js'

/** Runs after island discovery and before the Vue compiler's pre hooks. */
export function createDirectivePlugin(entryExt: string[]): Plugin {
  return {
    name: 'visle:client-directive',
    enforce: 'pre',

    transform: {
      order: 'pre',
      handler(code, id) {
        if (!code.includes('v-client') || id.startsWith('\0')) return null

        const { fileName, query } = parseId(id)
        if (
          !hasEntryExt(fileName, entryExt) ||
          query.vue ||
          /[?&](?:raw|url|worker|sharedworker)(?:[=&]|$)/.test(id)
        ) {
          return null
        }

        const ast = parse(code).descriptor.template?.ast
        if (!ast) return null

        const source = new MagicString(code)
        for (const element of findVClientElements(ast.children)) {
          for (const prop of element.props) {
            if (!isClientDirective(prop)) continue

            // Only replace the name so the original quoting, entities and expression mappings survive.
            const start = prop.loc.start.offset
            source.overwrite(
              start,
              start + prop.loc.source.search(/(?:\s|=|$)/),
              `__visle_strategy__="${prop.arg?.content ?? 'load'}"` +
                (prop.exp ? ' :__visle_options__' : ''),
            )
          }
        }

        if (!source.hasChanged()) return null

        return {
          code: source.toString(),
          map: source.generateMap({ source: id, includeContent: true, hires: true }),
        }
      },
    },
  }
}
