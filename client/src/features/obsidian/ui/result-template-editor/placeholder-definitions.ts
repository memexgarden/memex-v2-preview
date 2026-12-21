import type { ResultTemplateMetadata } from '@app/common/features/result-templates'
import type { TemplatePlaceholderDefinition } from '../../../../../touchpoints/obsidian/pull-import-definitions'

export function mergePlaceholderDefinitions(
    ...definitionLists: TemplatePlaceholderDefinition[][]
): TemplatePlaceholderDefinition[] {
    const definitions = new Map<string, TemplatePlaceholderDefinition>()
    for (const definition of definitionLists.flat()) {
        if (!isAvailableTemplatePlaceholder(definition.path)) {
            continue
        }
        definitions.set(definition.path, definition)
    }

    return [...definitions.values()].sort(
        (first, second) =>
            getPlaceholderPriority(first) - getPlaceholderPriority(second),
    )
}

function isAvailableTemplatePlaceholder(path: string): boolean {
    const normalizedPath = path.toLowerCase()
    const normalizedLeaf = normalizedPath.split('.').at(-1) ?? normalizedPath
    const excludedPaths = new Set([
        'id',
        'content_id',
        'library_id',
        'status',
        'unsaved',
        'renderkey',
        'type',
        'snippets',
        'import_updated_at',
        'rule_id',
        'rule_order',
        'tag_ids',
        'content',
        'private',
        'parent_content_id',
        'parent_library_id',
        'parent_content_type',
        'content.type',
        'user_id',
        'tag_entities',
        'related_content_entities',
    ])

    if (
        excludedPaths.has(normalizedPath) ||
        normalizedPath.startsWith('content.')
    ) {
        return false
    }

    return !(
        normalizedLeaf === 'isfake' ||
        normalizedLeaf === 'faketype' ||
        normalizedLeaf === 'selectedresultcontentid' ||
        normalizedPath.startsWith('pendingsearchentry') ||
        normalizedPath.startsWith('pendingimageupload') ||
        normalizedPath.startsWith('pendingpdfimport') ||
        normalizedPath.startsWith('kindleimportsave')
    )
}

export function getMetadataPlaceholderDefinitions(
    metadata: ResultTemplateMetadata,
): TemplatePlaceholderDefinition[] {
    const paths = new Set<string>()

    const visit = (value: unknown, path: string, depth: number): void => {
        const isNestedRecord = isRecord(value)
        if (path.length > 0 && !isNestedRecord) {
            paths.add(path)
        }
        if (depth >= 4 || !isNestedRecord) {
            return
        }

        for (const [key, nestedValue] of Object.entries(value)) {
            visit(
                nestedValue,
                path.length > 0 ? `${path}.${key}` : key,
                depth + 1,
            )
        }
    }

    visit(metadata, '', 0)

    return [...paths].map((path) => ({
        path,
        label: humanizePlaceholderPath(path),
    }))
}

function getPlaceholderPriority(
    placeholder: TemplatePlaceholderDefinition,
): number {
    const path = placeholder.path.toLowerCase()
    const leaf = path.split('.').at(-1) ?? path
    const label = placeholder.label.toLowerCase()

    if (label.includes('json')) {
        return 100
    }
    if (
        leaf === 'title' ||
        leaf === 'name' ||
        leaf === 'subtitle' ||
        leaf === 'source_title'
    ) {
        return 10
    }
    if (leaf === 'text' || leaf === 'description' || leaf === 'content') {
        return 20
    }
    if (
        leaf === 'url' ||
        leaf.endsWith('_url') ||
        leaf.endsWith('_urls') ||
        leaf.includes('share') ||
        leaf.includes('reader')
    ) {
        return 30
    }
    if (leaf === 'tags' || leaf === 'tag_names') {
        return 40
    }
    if (leaf === 'summary') {
        return 50
    }
    if (leaf === 'transcript') {
        return 60
    }
    if (
        leaf === 'id' ||
        leaf.endsWith('_id') ||
        leaf.endsWith('_ids') ||
        leaf === 'type' ||
        leaf.endsWith('_type') ||
        leaf === 'private' ||
        leaf.endsWith('_status') ||
        leaf === 'created_at' ||
        leaf === 'updated_at' ||
        leaf === 'import_updated_at' ||
        leaf === 'rule_order' ||
        leaf === 'storage_path' ||
        leaf === 'mime_type' ||
        leaf === 'tag_entities' ||
        leaf === 'related_content_entities' ||
        leaf === 'snippets'
    ) {
        return 100
    }

    return 70
}

function humanizePlaceholderPath(path: string): string {
    return path
        .split('.')
        .map((segment) =>
            segment
                .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
                .replace(/[_-]+/g, ' '),
        )
        .join(' › ')
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value != null && !Array.isArray(value)
}
