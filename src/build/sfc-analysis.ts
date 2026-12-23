import type { ObjectExpression } from '@babel/types'
import type {
  DirectiveNode,
  ElementNode,
  TemplateChildNode,
  SimpleExpressionNode,
} from '@vue/compiler-core'
import { NodeTypes } from '@vue/compiler-core'
import { parse, compileScript, type SFCDescriptor } from 'vue/compiler-sfc'

import { parseId } from './paths.js'

export interface IslandComponentInfo {
  tag: string
  importInfo?: ImportInfo
  resolvedPath?: string
}

/**
 * Extract all island components in the specified component code.
 *
 * @param id Extraction target component ID
 * @param code Extraction target component code
 * @param resolveId ID resolver function receiving resolving import source and importer ID
 * @returns An array of resolved island components info
 */
export async function extractIslandComponents(
  id: string,
  code: string,
  resolveId: (source: string, importer: string) => Promise<string | null>,
): Promise<IslandComponentInfo[]> {
  const { descriptor } = parse(code)

  if (!descriptor.template?.ast) {
    return []
  }

  // Build tag-name-to-import-source map from <script> block
  const importMap = buildImportMap(descriptor, id)

  // Find elements with v-client:load
  const matches = findVClientElements(descriptor.template.ast.children)

  if (matches.length === 0) {
    return []
  }

  // Resolve alias import sources in parallel
  return await Promise.all(
    matches.map(async (node) => {
      const importInfo = importMap.get(node.tag)
      if (!importInfo) {
        return {
          tag: node.tag,
          importInfo: undefined,
          resolvedPath: undefined,
        }
      }

      const resolvedId = await resolveId(importInfo.source, id)
      const resolvedPath = resolvedId ? parseId(resolvedId).fileName : undefined

      return {
        tag: node.tag,
        importInfo,
        resolvedPath,
      }
    }),
  )
}

export interface ImportInfo {
  source: string
  importedName: string // 'default' for default imports, or the named export name
}

/**
 * Parses import declarations from <script setup> or <script>
 * to build a tag-name-to-import mapping.
 */
export function buildImportMap(descriptor: SFCDescriptor, id: string): Map<string, ImportInfo> {
  const map = new Map<string, ImportInfo>()

  if (descriptor.scriptSetup) {
    const { imports } = compileScript(descriptor, { id })

    if (imports) {
      for (const [name, binding] of Object.entries(imports)) {
        map.set(name, {
          source: binding.source,
          importedName: binding.imported,
        })
      }
    }

    return map
  }

  if (descriptor.script) {
    const compiled = compileScript(descriptor, { id })
    const body = compiled.scriptAst!

    // Step 1: Build importName → ImportInfo map from import declarations
    const importSources = new Map<string, ImportInfo>()
    for (const node of body) {
      if (node.type === 'ImportDeclaration') {
        const source = node.source.value
        if (typeof source === 'string') {
          for (const specifier of node.specifiers) {
            if (specifier.type === 'ImportDefaultSpecifier') {
              importSources.set(specifier.local.name, { source, importedName: 'default' })
            } else if (specifier.type === 'ImportSpecifier') {
              const imported = specifier.imported
              const importedName = imported.type === 'Identifier' ? imported.name : imported.value
              importSources.set(specifier.local.name, { source, importedName })
            }
          }
        }
      }
    }

    // Step 2: Find options object from export default
    // Supports: export default { ... } and export default fn({ ... })
    let optionsObject: ObjectExpression | undefined
    for (const node of body) {
      if (node.type === 'ExportDefaultDeclaration') {
        if (node.declaration.type === 'ObjectExpression') {
          // export default { ... }
          optionsObject = node.declaration
        } else if (
          node.declaration.type === 'CallExpression' &&
          node.declaration.arguments[0]?.type === 'ObjectExpression'
        ) {
          // export default defineComponent({ ... })
          optionsObject = node.declaration.arguments[0]
        }
      }
    }

    // Step 3: Extract components option to get tag name mappings
    const componentMap = new Map<string, string>() // tagName → importName
    if (optionsObject) {
      const componentsProp = optionsObject.properties.find(
        (p) =>
          p.type === 'ObjectProperty' &&
          ((p.key.type === 'Identifier' && p.key.name === 'components') ||
            (p.key.type === 'StringLiteral' && p.key.value === 'components')),
      )
      if (
        componentsProp?.type === 'ObjectProperty' &&
        componentsProp.value.type === 'ObjectExpression'
      ) {
        for (const prop of componentsProp.value.properties) {
          if (prop.type !== 'ObjectProperty' || prop.value.type !== 'Identifier') {
            continue
          }
          const keyName =
            prop.key.type === 'Identifier'
              ? prop.key.name
              : prop.key.type === 'StringLiteral'
                ? prop.key.value
                : undefined
          if (keyName) {
            componentMap.set(keyName, prop.value.name)
          }
        }
      }
    }

    // Step 4: Combine — use componentMap if available, otherwise fall back to import names
    if (componentMap.size > 0) {
      for (const [tagName, importName] of componentMap) {
        const info = importSources.get(importName)
        if (info) {
          map.set(tagName, info)
        }
      }
    } else {
      for (const [importName, info] of importSources) {
        map.set(importName, info)
      }
    }
  }

  return map
}

/**
 * Recursively finds elements with v-client:* directive.
 */
export function findVClientElements(children: TemplateChildNode[]): ElementNode[] {
  const results: ElementNode[] = []

  for (const child of children) {
    if (child.type !== NodeTypes.ELEMENT) {
      continue
    }

    if (child.props.some(isClientDirective)) {
      results.push(child)
    }

    if (child.children.length > 0) {
      results.push(...findVClientElements(child.children))
    }
  }

  return results
}

export function isClientDirective(
  prop: ElementNode['props'][number],
): prop is DirectiveNode & { arg?: SimpleExpressionNode } {
  return (
    prop.type === NodeTypes.DIRECTIVE &&
    prop.name === 'client' &&
    (!prop.arg ||
      (prop.arg.type === NodeTypes.SIMPLE_EXPRESSION &&
        prop.arg.isStatic &&
        ['load', 'visible', 'idle', 'media'].includes(prop.arg.content)))
  )
}
