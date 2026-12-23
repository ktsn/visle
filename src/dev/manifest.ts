import type { ViteDevServer } from 'vite'

import type { RuntimeManifest } from '../server/manifest.js'
import { islandsBootstrapPath, viteDevClientPath } from '../shared/entry.js'
import { getServerEnvironment } from './index.js'
import { collectDevEntryCssIds } from './style.js'

/**
 * Creates a dev-mode RuntimeManifest that resolves source and virtual asset URLs.
 */
export function createDevManifest(devServer: ViteDevServer): RuntimeManifest {
  const base = devAssetBase(devServer)

  function applyServeBase(filePath: string): string {
    return `${base}${filePath}`
  }

  return {
    async getClientImportId(componentRelativePath: string): Promise<string> {
      return applyServeBase(`/${componentRelativePath}`)
    },

    async getBootstrapJsIds(hasIsland: boolean): Promise<string[]> {
      const ids = [applyServeBase(viteDevClientPath)]
      if (hasIsland) {
        ids.push(applyServeBase(islandsBootstrapPath))
      }
      return ids
    },

    async getEntryCssIds(componentPath: string): Promise<string[]> {
      const cssIds = await collectDevEntryCssIds(
        devServer,
        getServerEnvironment(devServer),
        componentPath,
      )
      return cssIds.map(applyServeBase)
    },
  }
}

/**
 * Asset prefix for both dev loaders, without a trailing slash.
 */
export function devAssetBase(devServer: ViteDevServer): string {
  const { base, server } = devServer.config
  const origin = server.origin?.replace(/\/$/, '') ?? ''
  const baseUrl = new URL(base, 'https://example.com')
  return origin + baseUrl.pathname.replace(/\/$/, '')
}
