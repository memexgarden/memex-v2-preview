import { IMAGE_EXTENSIONS } from './save-content-entity-shared'

export function isImageUrl(url: string): boolean {
    const normalized = url.toLowerCase()
    return IMAGE_EXTENSIONS.some((ext) => normalized.endsWith(ext))
}
