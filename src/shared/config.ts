import type { Options } from '@vitejs/plugin-vue'
import type { Plugin } from 'vite'

/**
 * Configuration for Visle plugin
 */
export interface VisleConfig {
  entryDir?: string
  entryExt?: string[]
  serverOutDir?: string
  clientOutDir?: string
  dts?: string | null

  /**
   * Controls whether Visle supplies the `ssr` environment entry and output
   * options or receives them from another Vite plugin.
   *
   * @default 'components'
   */
  serverBuild?: 'components' | 'integrated'

  /** @vitejs/plugin-vue options */
  vue?: Options

  /**
   * Replaces @vitejs/plugin-vue. Must compile the transformed SFC source in
   * every environment and expose matching SSR and client style URLs.
   * Mutually exclusive with `vue`.
   */
  vuePlugin?: Plugin | Plugin[]
}

/**
 * Resolved configuration with defaults for the built-in compiler
 */
export type ResolvedVisleConfig = Required<Omit<VisleConfig, 'vuePlugin'>> &
  Pick<VisleConfig, 'vuePlugin'>

export const defaultConfig: ResolvedVisleConfig = {
  entryDir: 'src/pages',
  entryExt: ['.vue'],
  clientOutDir: 'dist/client',
  serverOutDir: 'dist/server',
  dts: 'src/visle-generated.d.ts',
  serverBuild: 'components',
  vue: {},
}

const visleConfigKey = '__visle'

/**
 * Stores resolved visle config on Vite's resolved config object.
 */
export function setVisleConfig(viteConfig: Record<string, any>, config: ResolvedVisleConfig): void {
  viteConfig[visleConfigKey] = config
}

/**
 * Retrieves resolved visle config from Vite's resolved config object.
 */
export function getVisleConfig(viteConfig: Record<string, any>): ResolvedVisleConfig {
  const config = viteConfig[visleConfigKey]
  if (!config) {
    throw new Error('Visle config is not set. Make sure visle plugin is added to the Vite config.')
  }
  return config
}
