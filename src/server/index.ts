import type { AllowedComponentProps, ComponentCustomProps, Directive, VNodeProps } from 'vue'

declare module 'vue' {
  interface GlobalDirectives {
    /** Hydrate an island on load, visibility, idle time, or a media query match. */
    vClient: Directive<
      Element,
      undefined | { rootMargin?: string } | { timeout?: number } | string,
      never,
      'load' | 'visible' | 'idle' | 'media'
    >
  }
}

export { createRender } from './render.js'
export { createBundleLoader } from './bundle-loader.js'
export type { BuildManifest, ManifestSource } from '../shared/manifest.js'
export type { LoaderSource } from './bundle-loader.js'
export type { RuntimeManifest } from './manifest.js'
export type {
  RenderArgs,
  RenderContext,
  RenderFunction,
  RenderLoader,
  RenderOptions,
} from './render.js'

export type ComponentProps<T> = T extends new (...args: any) => { $props: infer P }
  ? // ComponentCustomProps can have extra fields with declaration merging.
    // oxlint-disable-next-line typescript/no-redundant-type-constituents
    Omit<P, keyof VNodeProps | keyof AllowedComponentProps | keyof ComponentCustomProps>
  : Record<string, unknown>

/**
 * Map of component paths to their props types.
 * Populated by the generated d.ts file via module augmentation.
 * Pass to `createRender<VisleEntries>()` for type-safe rendering.
 */
export interface VisleEntries {}
