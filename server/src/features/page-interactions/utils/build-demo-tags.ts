import { generateUUID, type TagEntity } from './save-content-entity-shared'

export function buildDemoTags(tagNames: string[], now: number): TagEntity[] {
    return tagNames.map((name) => ({
        id: generateUUID(),
        name,
        created_at: now,
        updated_at: now,
    }))
}
