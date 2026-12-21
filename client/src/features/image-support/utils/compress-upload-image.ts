import Compressor from 'compressorjs'

import {
    MAX_IMAGE_DIMENSION,
    type UploadImageFileInput,
    normalizeUploadImageFileName,
    toWebpFileName,
    UPLOAD_IMAGE_MIME_TYPE,
    UPLOAD_IMAGE_QUALITY,
} from '@app/common/features/image-compression/config'

function normalizeBase64Bytes(bytesBase64: string): string {
    if (!bytesBase64.startsWith('data:')) {
        return bytesBase64
    }

    const match = bytesBase64.match(/^data:[^;]+;base64,(.+)$/)
    return match?.[1] ?? bytesBase64
}

function decodeBase64Bytes(bytesBase64: string): Uint8Array {
    const binary = atob(normalizeBase64Bytes(bytesBase64))
    return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

export function createUploadImageFile(input: UploadImageFileInput): File {
    const fileName = normalizeUploadImageFileName(input.fileName)
    const bytes =
        typeof input.bytes === 'string'
            ? decodeBase64Bytes(input.bytes)
            : input.bytes instanceof Uint8Array
              ? Uint8Array.from(input.bytes)
              : new Uint8Array(input.bytes)
    const buffer = bytes.slice().buffer

    return new File([buffer], fileName, {
        type: input.mimeType,
    })
}

export async function compressUploadImage(file: File): Promise<File> {
    // Extension service workers cannot use Compressor's DOM Image and canvas.
    if (typeof document === 'undefined') {
        const bitmap = await createImageBitmap(file, {
            imageOrientation: 'from-image',
        })
        try {
            const scale = Math.min(
                1,
                MAX_IMAGE_DIMENSION / bitmap.width,
                MAX_IMAGE_DIMENSION / bitmap.height,
            )
            const canvas = new OffscreenCanvas(
                Math.max(1, Math.round(bitmap.width * scale)),
                Math.max(1, Math.round(bitmap.height * scale)),
            )
            const context = canvas.getContext('2d')
            if (!context) {
                throw new Error('Could not create image compression canvas')
            }
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

            const result = await canvas.convertToBlob({
                type: UPLOAD_IMAGE_MIME_TYPE,
                quality: UPLOAD_IMAGE_QUALITY,
            })
            if (result.type !== UPLOAD_IMAGE_MIME_TYPE) {
                throw new Error('WebP image compression is not supported')
            }

            return new File([result], toWebpFileName(file.name), {
                type: result.type,
                lastModified: file.lastModified || Date.now(),
            })
        } finally {
            bitmap.close()
        }
    }

    return new Promise((resolve, reject) => {
        void new Compressor(file, {
            strict: false,
            checkOrientation: true,
            maxWidth: MAX_IMAGE_DIMENSION,
            maxHeight: MAX_IMAGE_DIMENSION,
            quality: UPLOAD_IMAGE_QUALITY,
            mimeType: UPLOAD_IMAGE_MIME_TYPE,
            convertSize: 0,
            success(result) {
                if (result.type !== UPLOAD_IMAGE_MIME_TYPE) {
                    reject(new Error('WebP image compression is not supported'))
                    return
                }
                if (result instanceof File) {
                    resolve(result)
                    return
                }

                resolve(
                    new File([result], toWebpFileName(file.name), {
                        type: UPLOAD_IMAGE_MIME_TYPE,
                        lastModified: file.lastModified || Date.now(),
                    }),
                )
            },
            error(error) {
                reject(error)
            },
        })
    })
}

export async function compressUploadImageInput(
    input: UploadImageFileInput,
): Promise<File> {
    return compressUploadImage(createUploadImageFile(input))
}

export type { UploadImageFileInput } from '@app/common/features/image-compression/config'
