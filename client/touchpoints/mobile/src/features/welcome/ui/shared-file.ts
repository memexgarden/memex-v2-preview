import type { ShareIntent, ShareIntentFile } from 'expo-share-intent'
import { getSharedHttpUrlFromShareIntent } from './mobile-share-intent'
import type { NativeSharedFileServiceInterface } from '../services/native-shared-file-service'
import type { MobileSharedPayloadItem } from '../utils/screen-helpers'

const MAX_CONCURRENT_IMAGE_READS = 2

const isImageShareFile = (file: ShareIntentFile): boolean =>
    file.mimeType?.startsWith('image/') ?? false

async function readSharedImageFileAsDataUrl(
    file: ShareIntentFile,
    fileService: NativeSharedFileServiceInterface,
): Promise<MobileSharedPayloadItem | null> {
    if (!isImageShareFile(file) || !file.path) {
        return null
    }

    try {
        return {
            kind: 'image',
            value: await fileService.readAsDataUrl(file.path),
            fileName: file.fileName,
            mimeType: file.mimeType || undefined,
        }
    } catch {
        return null
    }
}

export async function extractForwardableShareItems(
    shareIntent: ShareIntent,
    fileService: NativeSharedFileServiceInterface,
): Promise<MobileSharedPayloadItem[]> {
    const items: MobileSharedPayloadItem[] = []
    const intentUrl = getSharedHttpUrlFromShareIntent(shareIntent)
    if (intentUrl) {
        items.push({ kind: 'url', value: intentUrl })
    }

    const files = shareIntent.files ?? []
    const fileItems: (MobileSharedPayloadItem | null)[] = []
    let nextIndex = 0
    const readFiles = async () => {
        while (nextIndex < files.length) {
            const index = nextIndex++
            fileItems[index] = await readSharedImageFileAsDataUrl(
                files[index],
                fileService,
            )
        }
    }
    await Promise.all(
        Array.from(
            { length: Math.min(files.length, MAX_CONCURRENT_IMAGE_READS) },
            readFiles,
        ),
    )
    items.push(
        ...fileItems.filter(
            (item): item is MobileSharedPayloadItem => item != null,
        ),
    )
    return items
}
