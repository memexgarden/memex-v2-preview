import type { SkillDetail, SkillMetadata } from './types'
import { FEATURED_SKILL_IDS } from './skill-ids'

type SkillMetadataModule = {
    default: SkillMetadata
}

const metadataModules = import.meta.glob<SkillMetadataModule>(
    './library/*/metadata.json',
)
const markdownModules = import.meta.glob<string>('./library/*/skill.md', {
    query: '?raw',
    import: 'default',
})

function getSkillIdFromPath(path: string, fileName: string): string | null {
    const escapedFileName = fileName.replace('.', '\\.')
    const match = path.match(new RegExp(`/([^/]+)/${escapedFileName}$`))

    return match?.[1] ?? null
}

const metadataModuleById = Object.fromEntries(
    Object.entries(metadataModules).flatMap(([path, loader]) => {
        const id = getSkillIdFromPath(path, 'metadata.json')

        return id == null ? [] : [[id, loader]]
    }),
) as Record<string, () => Promise<SkillMetadataModule>>

const markdownModuleById = Object.fromEntries(
    Object.entries(markdownModules).flatMap(([path, loader]) => {
        const id = getSkillIdFromPath(path, 'skill.md')

        return id == null ? [] : [[id, loader]]
    }),
) as Record<string, () => Promise<string>>

function normalizeSkillMetadata(metadata: SkillMetadata): SkillMetadata {
    return {
        ...metadata,
        tags: [...metadata.tags].sort((a, b) => a.localeCompare(b)),
    }
}

export async function loadSkillMetadataById(
    id: string,
): Promise<SkillMetadata | null> {
    if (!Object.hasOwn(metadataModuleById, id)) {
        return null
    }

    const metadataModule = await metadataModuleById[id]()

    return normalizeSkillMetadata(metadataModule.default)
}

export async function loadFeaturedSkillMetadata(): Promise<SkillMetadata[]> {
    const skills = await Promise.all(
        FEATURED_SKILL_IDS.map((id) => loadSkillMetadataById(id)),
    )

    return skills.filter(
        (skill): skill is SkillMetadata => skill?.featured === true,
    )
}

export async function loadAllSkillMetadata(): Promise<SkillMetadata[]> {
    const skills = await Promise.all(
        Object.values(metadataModuleById).map(async (loader) => {
            const metadataModule = await loader()

            return normalizeSkillMetadata(metadataModule.default)
        }),
    )

    return skills.sort((a, b) => a.title.localeCompare(b.title))
}

export async function loadSkillDetail(id: string): Promise<SkillDetail | null> {
    if (!Object.hasOwn(markdownModuleById, id)) {
        return null
    }

    const [metadata, markdown] = await Promise.all([
        loadSkillMetadataById(id),
        markdownModuleById[id](),
    ])

    if (metadata == null || markdown == null) {
        return null
    }

    return { metadata, markdown }
}
