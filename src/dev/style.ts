import { existsSync } from 'node:fs'

import type { DevEnvironment, EnvironmentModuleNode, ViteDevServer } from 'vite'

import { hasEntryExt } from '../build/paths.js'
import { getVisleConfig } from '../shared/config.js'
import { isCSS } from '../shared/module-id.js'
import { asAbs, relative, resolve } from '../shared/path.js'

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
  const { entryDir, entryExt } = getVisleConfig(devServer.config)

  const graph = serverEnvironment.moduleGraph
  const entries = entryExt.map((ext) => resolve(root, `${entryDir}/${componentPath}${ext}`))
  let entryModule = entries
    .map((id) => graph.getModuleById(id))
    .find((module) => module?.transformResult)

  if (!entryModule) {
    // Early manifest requests need the compiler's actual style IDs too.
    const entry = entries.find(existsSync)
    if (!entry) return []

    // Vite's resolver accounts for symlinks and resolve.preserveSymlinks.
    const [url, id] = await graph.resolveUrl('/' + relative(root, entry))
    entryModule = graph.getModuleById(id)
    if (!entryModule?.transformResult) {
      await serverEnvironment.transformRequest(url)
      entryModule = graph.getModuleById(id)
      if (!entryModule) return []
    }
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
        urls.add(module.url.startsWith('/') ? module.url : '/' + module.url)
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
