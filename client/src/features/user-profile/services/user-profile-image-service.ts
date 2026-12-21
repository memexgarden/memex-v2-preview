import type { UserProfileImageServiceInterface } from '../types'

export interface UserProfileImageServiceDeps {
    createFileReader(): FileReader
    createImage(): HTMLImageElement
    createCanvas(): HTMLCanvasElement
    createObjectUrl(blob: Blob): string
    revokeObjectUrl(url: string): void
    createFile(bits: BlobPart[], name: string, options: FilePropertyBag): File
    now(): number
}

function stripDataUrlPrefix(dataUrl: string): string {
    const commaIndex = dataUrl.indexOf(',')
    return commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl
}

function getConstrainedSize(params: {
    width: number
    height: number
    maxDimension: number
}): { width: number; height: number } {
    const scale = Math.min(
        1,
        params.maxDimension / Math.max(params.width, params.height),
    )

    return {
        width: Math.max(1, Math.round(params.width * scale)),
        height: Math.max(1, Math.round(params.height * scale)),
    }
}

export class UserProfileImageService implements UserProfileImageServiceInterface {
    constructor(private readonly deps: UserProfileImageServiceDeps) {}

    readFileAsBase64(file: File): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = this.deps.createFileReader()
            reader.onload = () => {
                if (typeof reader.result !== 'string') {
                    reject(new Error('Failed to read profile image'))
                    return
                }
                resolve(stripDataUrlPrefix(reader.result))
            }
            reader.onerror = () => {
                reject(
                    reader.error ?? new Error('Failed to read profile image'),
                )
            }
            reader.readAsDataURL(file)
        })
    }

    async convertImage(params: {
        file: File
        maxDimension: number
        outputName: string
        imageLabel: string
        mimeType: string
    }): Promise<File> {
        const image = await this.loadImage(params.file)
        const sourceWidth = image.naturalWidth || image.width
        const sourceHeight = image.naturalHeight || image.height
        if (!sourceWidth || !sourceHeight) {
            throw new Error(
                `${params.imageLabel} image dimensions are unavailable`,
            )
        }

        const { width, height } = getConstrainedSize({
            width: sourceWidth,
            height: sourceHeight,
            maxDimension: params.maxDimension,
        })
        const canvas = this.deps.createCanvas()
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) {
            throw new Error('Canvas is unavailable')
        }

        context.drawImage(image, 0, 0, width, height)
        const blob = await this.canvasToBlob(canvas, params.mimeType)
        if (blob.type !== params.mimeType) {
            throw new Error(
                `Browser did not encode WebP ${params.imageLabel} image`,
            )
        }

        return this.deps.createFile([blob], params.outputName, {
            type: params.mimeType,
            lastModified: this.deps.now(),
        })
    }

    private loadImage(file: File): Promise<HTMLImageElement> {
        return new Promise((resolve, reject) => {
            const objectUrl = this.deps.createObjectUrl(file)
            const image = this.deps.createImage()

            image.onload = () => {
                this.deps.revokeObjectUrl(objectUrl)
                resolve(image)
            }
            image.onerror = () => {
                this.deps.revokeObjectUrl(objectUrl)
                reject(new Error('Failed to load profile image'))
            }
            image.src = objectUrl
        })
    }

    private canvasToBlob(
        canvas: HTMLCanvasElement,
        mimeType: string,
    ): Promise<Blob> {
        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (!blob) {
                    reject(new Error('Failed to encode profile image'))
                    return
                }
                resolve(blob)
            }, mimeType)
        })
    }
}
