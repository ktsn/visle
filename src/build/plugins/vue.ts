import vuePlugin from '@vitejs/plugin-vue'
import { createObjectProperty, createSimpleExpression, NodeTypes } from '@vue/compiler-core'
import MagicString from 'magic-string'
import type { Plugin } from 'vite'
import { parse } from 'vue/compiler-sfc'

import { generateComponentId } from '../../shared/component-id.js'
import type { ResolvedVisleConfig } from '../../shared/config.js'
import { hasEntryExt } from '../paths.js'
import { findVClientElements, isClientDirective } from '../sfc-analysis.js'

/**
 * Wrap @vitejs/plugin-vue to inject Visle specific options.
 * Users can specify their own options in the Visle config, which will be merged with the defaults.
 */
export function wrapVuePlugin(config: ResolvedVisleConfig) {
  return vuePlugin({
    ...config.vue,

    features: {
      ...config.vue?.features,
      componentIdGenerator: (filePath, source, isProduction) => {
        return generateComponentId(filePath, source, isProduction ?? false)
      },
    },

    template: {
      ...config.vue?.template,

      compilerOptions: {
        ...config.vue?.template?.compilerOptions,

        isCustomElement: (tag) => {
          return (
            tag === 'vue-island' || config.vue?.template?.compilerOptions?.isCustomElement?.(tag)
          )
        },

        directiveTransforms: {
          ...config.vue?.template?.compilerOptions?.directiveTransforms,

          // server-transform plugin searches v-client directive to detect
          // island component. Strip v-client directive here to make sure to
          // remove it in all environment.
          client: (dir) => {
            const props = [
              createObjectProperty(
                createSimpleExpression('__visle_strategy__', true),
                createSimpleExpression(
                  JSON.stringify(
                    dir.arg?.type === NodeTypes.SIMPLE_EXPRESSION ? dir.arg.content : 'load',
                  ),
                  false,
                ),
              ),
            ]

            if (dir.exp) {
              props.push(
                createObjectProperty(createSimpleExpression('__visle_options__', true), dir.exp),
              )
            }

            return { props }
          },
        },
      },
    },
  })
}

/** Runs after island discovery and before the external compiler's pre hooks. */
export function clientDirectivePlugin(entryExt: string[]): Plugin {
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
            `__visle_strategy__="${prop.arg.content}"` + (prop.exp ? ' :__visle_options__' : ''),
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
