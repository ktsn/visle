import MagicString from 'magic-string'
import type { Plugin } from 'vite'
import { parse } from 'vue/compiler-sfc'

import { hasEntryExt } from '../paths.js'
import { findVClientElements, isClientDirective } from '../sfc-analysis.js'

/** Runs after island discovery and before the Vue compiler's pre hooks. */
export function createDirectivePlugin(entryExt: string[]): Plugin {
  return {
    name: 'visle:client-directive',
    enforce: 'pre',

    transform(code, id) {
      if (
        id.startsWith('\0') ||
        id.includes('?') ||
        !hasEntryExt(id, entryExt) ||
        !code.includes('v-client')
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
  }
}
