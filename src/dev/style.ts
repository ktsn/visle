import fs from 'node:fs/promises'

import type { DevEnvironment, EnvironmentModuleNode, ViteDevServer } from 'vite'
import { parse, type SFCBlock } from 'vue/compiler-sfc'

import { hasEntryExt } from '../build/paths.js'
import { generateComponentId } from '../shared/component-id.js'
import { getVisleConfig } from '../shared/config.js'
import { isCSS } from '../shared/module-id.js'
import { asAbs, asRel, dirname, join, relative, resolve } from '../shared/path.js'

interface CollectDevEntryCssIdsOptions {
  onModule?: (module: EnvironmentModuleNode) => void
}

/**
 * Collects the CSS URLs for an entry from a populated server environment graph.
 * This runs in Vite's host process, never in the application runtime.
 */
export async function collectDevEntryCssIds(
  devServer: ViteDevServer,
  serverEnvironment: DevEnvironment,
  componentPath: string,
  options: CollectDevEntryCssIdsOptions = {},
): Promise<string[]> {
  const root = asAbs(devServer.config.root)
  const { entryDir, entryExt, vuePlugin } = getVisleConfig(devServer.config)

  async function getComponentCssIds(componentRelativePath: string): Promise<string[]> {
    const absPath = resolve(root, componentRelativePath)

    if (!hasEntryExt(absPath, entryExt)) {
      return []
    }

    const code = await fs.readFile(absPath, 'utf-8')
    const descriptor = parse(code).descriptor
    const componentId = generateComponentId(componentRelativePath, code, false)

    return Promise.all(
      descriptor.styles.map(async (style, index) => {
        const attrsQuery = attrsToQuery(style.attrs, 'css')
        const srcQuery = style.src ? (style.scoped ? `&src=${componentId}` : '&src=true') : ''
        const scopedQuery = style.scoped ? `&scoped=${componentId}` : ''
        const query = `?vue&type=style&index=${index}${srcQuery}${scopedQuery}`

        let stylePath: string
        if (!style.src) {
          stylePath = `/${componentRelativePath}`
        } else if (style.src.startsWith('.')) {
          const componentDir = dirname(asRel(componentRelativePath))
          stylePath = '/' + join(componentDir, style.src)
        } else {
          const result = await serverEnvironment.pluginContainer.resolveId(style.src, absPath)
          const resolved = result?.id
          stylePath = resolved ? '/' + relative(root, asAbs(resolved)) : '/' + style.src
        }

        let styleId = `${stylePath}${query}${attrsQuery}`
        if (style.module) {
          // Inject `.module` before the language suffix so Vite handles CSS modules.
          styleId = styleId.replace(/\.(\w+)$/, '.module.$1')
        }

        return styleId
      }),
    )
  }

  let entryModule: EnvironmentModuleNode | undefined
  for (const extension of entryExt) {
    const candidate = `${entryDir}/${componentPath}${extension}`
    const candidateAbsolutePath = resolve(root, candidate)
    const module = serverEnvironment.moduleGraph.getModuleById(candidateAbsolutePath)
    if (module) {
      entryModule = module
      break
    }
  }

  if (!entryModule) {
    // Callers can request the manifest before rendering the entry.
    if (vuePlugin) return []
    return getComponentCssIds(`${entryDir}/${componentPath}${entryExt[0]}`)
  }

  const urls = new Set<string>()
  const visited = new Set<EnvironmentModuleNode>()
  const watched = new Set<EnvironmentModuleNode>()

  function watch(module: EnvironmentModuleNode): void {
    if (watched.has(module)) return
    watched.add(module)
    options.onModule?.(module)
    for (const imported of module.importedModules) watch(imported)
  }

  if (options.onModule) watch(entryModule)

  function walk(module: EnvironmentModuleNode): void {
    if (visited.has(module)) return
    visited.add(module)

    if (isCSS(module.url)) {
      // Vite already expands @import (including media conditions) in this sheet.
      // Value imports expose CSS text or a URL without applying it to the page.
      if (!/[?&](?:inline|raw|url)(?:[=&]|$)/.test(module.url)) {
        urls.add(module.url)
      }
      return
    }

    // Preserve Visle's parent-before-child cascade for SFC style blocks.
    if (module.id && hasEntryExt(module.id, entryExt)) {
      for (const imported of module.importedModules) {
        if (/[?&]type=style(?:&|$)/.test(imported.url)) walk(imported)
      }
    }

    for (const imported of module.importedModules) {
      walk(imported)
    }
  }
  walk(entryModule)

  return [...urls]
}

const ignoredStyleAttributes = new Set([
  'id',
  'index',
  'src',
  'type',
  'lang',
  'module',
  'scoped',
  'generic',
])

/** Borrowed from @vitejs/plugin-vue. */
function attrsToQuery(
  attrs: SFCBlock['attrs'],
  langFallback?: string,
  forceLangFallback = false,
): string {
  let query = ''

  for (const name in attrs) {
    const value = attrs[name]
    if (!ignoredStyleAttributes.has(name)) {
      query += `&${encodeURIComponent(name)}${value ? `=${encodeURIComponent(value)}` : ''}`
    }
  }

  if (langFallback || attrs.lang) {
    query +=
      'lang' in attrs
        ? forceLangFallback
          ? `&lang.${langFallback}`
          : `&lang.${attrs.lang}`
        : `&lang.${langFallback}`
  }

  return query
}
