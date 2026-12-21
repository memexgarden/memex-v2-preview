import type { DBDocument } from '../../../storage/types'

export interface FaviconDoc extends DBDocument {
    data: Uint8Array
    mimeType: string
    favicon_url: string
}
