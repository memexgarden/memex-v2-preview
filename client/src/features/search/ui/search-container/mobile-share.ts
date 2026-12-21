import { isAccountChangedError } from '@/features/auth/utils/require-current-account'
import { dataUrlToBase64 } from '@app/common/utils/blob-utils'

export const MOBILE_SHARE_EVENT_NAME = 'memex-mobile-share'
export const MOBILE_SHARE_WINDOW_KEY = '__MEMEX_MOBILE_PENDING_SHARE__'
export type MobileSharedPayloadItem =
    | {
          kind: 'url'
          value: string
          placeholderId?: string
          recipientUserId?: string
      }
    | {
          kind: 'image'
          value: string
          fileName?: string
          mimeType?: string
          placeholderId?: string
          recipientUserId?: string
      }
    | {
          kind: 'image-placeholder'
          id: string
          fileName?: string
      }
    | {
          kind: 'image-cancelled'
          id: string
      }
export const isHttpUrl = (value: string): boolean => /^https?:\/\//i.test(value)
const isImageDataUrl = (value: string): boolean =>
    /^data:image\/[a-z0-9.+-]+;base64,/i.test(value)
const getSharedImageExtension = (mimeType: string): string => {
    switch (mimeType) {
        case 'image/jpeg':
            return 'jpg'
        case 'image/png':
            return 'png'
        case 'image/gif':
            return 'gif'
        case 'image/webp':
            return 'webp'
        case 'image/svg+xml':
            return 'svg'
        default:
            return 'png'
    }
}
const createFileFromMobileSharedImage = (
    item: Extract<
        MobileSharedPayloadItem,
        {
            kind: 'image'
        }
    >,
    index: number,
): File | null => {
    const parsed = dataUrlToBase64(item.value)
    if (parsed == null) {
        return null
    }
    const bytesString = atob(parsed.base64)
    const bytes = new Uint8Array(bytesString.length)
    for (let i = 0; i < bytesString.length; i++) {
        bytes[i] = bytesString.charCodeAt(i)
    }
    const mimeType = item.mimeType?.trim() || parsed.mimeType
    const fileName =
        item.fileName?.trim() ||
        `shared-image-${index + 1}.${getSharedImageExtension(mimeType)}`
    return new File([bytes], fileName, {
        type: mimeType,
    })
}
export const normalizeMobileSharedItem = (
    value: unknown,
): MobileSharedPayloadItem | null => {
    if (typeof value === 'string') {
        const trimmedValue = value.trim()
        if (!trimmedValue || trimmedValue === 'memexShareKey') {
            return null
        }
        if (isHttpUrl(trimmedValue)) {
            return {
                kind: 'url',
                value: trimmedValue,
            }
        }
        if (isImageDataUrl(trimmedValue)) {
            return {
                kind: 'image',
                value: trimmedValue,
            }
        }
        return null
    }
    if (!value || typeof value !== 'object') {
        return null
    }
    const candidate = value as {
        kind?: unknown
        value?: unknown
        id?: unknown
        fileName?: unknown
        mimeType?: unknown
        placeholderId?: unknown
        recipientUserId?: unknown
    }
    const recipient =
        typeof candidate.recipientUserId === 'string'
            ? { recipientUserId: candidate.recipientUserId }
            : {}
    if (
        candidate.kind === 'url' &&
        typeof candidate.value === 'string' &&
        isHttpUrl(candidate.value.trim())
    ) {
        return {
            kind: 'url',
            value: candidate.value.trim(),
            ...recipient,
            placeholderId:
                typeof candidate.placeholderId === 'string'
                    ? candidate.placeholderId
                    : undefined,
        }
    }
    if (
        candidate.kind === 'image' &&
        typeof candidate.value === 'string' &&
        isImageDataUrl(candidate.value.trim())
    ) {
        return {
            kind: 'image',
            value: candidate.value.trim(),
            ...recipient,
            fileName:
                typeof candidate.fileName === 'string'
                    ? candidate.fileName
                    : undefined,
            mimeType:
                typeof candidate.mimeType === 'string'
                    ? candidate.mimeType
                    : undefined,
            placeholderId:
                typeof candidate.placeholderId === 'string'
                    ? candidate.placeholderId
                    : undefined,
        }
    }
    if (
        candidate.kind === 'image-placeholder' &&
        typeof candidate.id === 'string' &&
        candidate.id.trim()
    ) {
        return {
            kind: 'image-placeholder',
            id: candidate.id.trim(),
            fileName:
                typeof candidate.fileName === 'string'
                    ? candidate.fileName
                    : undefined,
        }
    }
    if (
        candidate.kind === 'image-cancelled' &&
        typeof candidate.id === 'string' &&
        candidate.id.trim()
    ) {
        return { kind: 'image-cancelled', id: candidate.id.trim() }
    }
    return null
}
export const getMobileSharedItemsFromPayload = (
    payload: unknown,
): MobileSharedPayloadItem[] => {
    if (!payload || typeof payload !== 'object') {
        return []
    }
    const candidate = payload as {
        items?: unknown
        url?: unknown
    }
    if (Array.isArray(candidate.items)) {
        return candidate.items
            .map((item) => normalizeMobileSharedItem(item))
            .filter((item): item is MobileSharedPayloadItem => item != null)
    }
    const fallbackItem = normalizeMobileSharedItem(candidate.url)
    return fallbackItem ? [fallbackItem] : []
}
export const parsePersistedMobileSharePayload = (
    rawPayload: string,
): unknown | undefined => {
    try {
        return JSON.parse(rawPayload)
    } catch {
        return undefined
    }
}
export async function dispatchMobileSharedImports(params: {
    items: MobileSharedPayloadItem[]
    importSharedUrl: (
        url: string,
        expectedUserId?: string,
    ) => Promise<void> | void
    importSharedImages?: (
        files: File[],
        expectedUserId?: string,
    ) => Promise<void> | void
    importSharedImagePlaceholder?: (params: {
        id: string
        fileName?: string
    }) => void
    finishSharedImagePlaceholder?: (id: string) => void
    onSharedImageCancelled?: () => void
    getCurrentUserId?: () => string | undefined
}): Promise<void> {
    const cancelledIds = new Set(
        params.items.flatMap((item) =>
            item.kind === 'image-cancelled' ? [item.id] : [],
        ),
    )
    const finishCancelled = (id: string) => {
        params.finishSharedImagePlaceholder?.(id)
        params.onSharedImageCancelled?.()
    }
    const importWithCancellation = async (save: () => Promise<void> | void) => {
        try {
            await save()
        } catch (error) {
            if (!isAccountChangedError(error)) throw error
            params.onSharedImageCancelled?.()
        }
    }
    const canImport = (
        item: Extract<MobileSharedPayloadItem, { value: string }>,
    ) => {
        if (item.placeholderId && cancelledIds.has(item.placeholderId)) {
            return false
        }
        if (
            item.recipientUserId !== undefined &&
            item.recipientUserId !== params.getCurrentUserId?.()
        ) {
            if (item.placeholderId) finishCancelled(item.placeholderId)
            return false
        }
        return true
    }
    cancelledIds.forEach(finishCancelled)
    params.items
        .filter(
            (
                item,
            ): item is Extract<
                MobileSharedPayloadItem,
                {
                    kind: 'image-placeholder'
                }
            > => item.kind === 'image-placeholder',
        )
        .filter((item) => !cancelledIds.has(item.id))
        .forEach((item) =>
            params.importSharedImagePlaceholder?.({
                id: item.id,
                fileName: item.fileName,
            }),
        )
    await Promise.all(
        params.items
            .filter(
                (
                    item,
                ): item is Extract<
                    MobileSharedPayloadItem,
                    {
                        kind: 'url'
                    }
                > => item.kind === 'url',
            )
            .filter(canImport)
            .map((item) => {
                if (item.placeholderId) {
                    params.finishSharedImagePlaceholder?.(item.placeholderId)
                }
                return importWithCancellation(() =>
                    item.recipientUserId === undefined
                        ? params.importSharedUrl(item.value)
                        : params.importSharedUrl(
                              item.value,
                              item.recipientUserId,
                          ),
                )
            }),
    )
    const importSharedImages = params.importSharedImages
    if (!importSharedImages) return

    const imagesByRecipient = new Map<string | undefined, File[]>()
    params.items
        .filter(
            (
                item,
            ): item is Extract<MobileSharedPayloadItem, { kind: 'image' }> =>
                item.kind === 'image',
        )
        .filter(canImport)
        .forEach((item, index) => {
            if (item.placeholderId) {
                params.finishSharedImagePlaceholder?.(item.placeholderId)
            }
            const file = createFileFromMobileSharedImage(item, index)
            if (file == null) return
            const files = imagesByRecipient.get(item.recipientUserId) ?? []
            files.push(file)
            imagesByRecipient.set(item.recipientUserId, files)
        })
    await Promise.all(
        Array.from(imagesByRecipient, ([userId, files]) =>
            importWithCancellation(() =>
                userId === undefined
                    ? importSharedImages(files)
                    : importSharedImages(files, userId),
            ),
        ),
    )
}
