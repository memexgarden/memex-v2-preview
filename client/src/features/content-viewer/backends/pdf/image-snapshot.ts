import type { PdfDecodedImageData, PdfImageRegion } from './image-regions'

type PdfImageObjectStore = {
    get?: (key: string, callback?: (value: unknown) => void) => unknown
}

type PdfPageWithObjectStores = {
    objs?: PdfImageObjectStore
    commonObjs?: PdfImageObjectStore
}

type PdfImageSnapshotPage = PdfPageWithObjectStores

export type PdfImageSnapshot = {
    bytesBase64: string
    dataUrl: string
    mimeType: string
    width: number
    height: number
    source: 'decoded-image' | 'canvas-crop'
}

export type PdfViewportRect = {
    left: number
    top: number
    width: number
    height: number
}

function splitPngDataUrl(dataUrl: string): PdfImageSnapshot | null {
    const match = /^data:(image\/png);base64,(.+)$/.exec(dataUrl)
    if (!match) {
        return null
    }

    return {
        bytesBase64: match[2],
        dataUrl,
        mimeType: match[1],
        width: 0,
        height: 0,
        source: 'decoded-image',
    }
}

function snapshotFromCanvas(
    canvas: HTMLCanvasElement,
    source: PdfImageSnapshot['source'],
): PdfImageSnapshot | null {
    const snapshot = splitPngDataUrl(canvas.toDataURL('image/png'))
    if (!snapshot) {
        return null
    }

    return {
        ...snapshot,
        width: canvas.width,
        height: canvas.height,
        source,
    }
}

function toImageDataBytes(
    image: PdfDecodedImageData,
): Uint8ClampedArray | null {
    if (!image.data) {
        return null
    }

    const pixelCount = image.width * image.height
    if (image.data.length === pixelCount * 4) {
        return new Uint8ClampedArray(image.data)
    }

    if (image.kind === 2 || image.data.length === pixelCount * 3) {
        const rgba = new Uint8ClampedArray(pixelCount * 4)
        for (
            let sourceIndex = 0, targetIndex = 0;
            sourceIndex < image.data.length && targetIndex < rgba.length;
            sourceIndex += 3, targetIndex += 4
        ) {
            rgba[targetIndex] = image.data[sourceIndex]
            rgba[targetIndex + 1] = image.data[sourceIndex + 1]
            rgba[targetIndex + 2] = image.data[sourceIndex + 2]
            rgba[targetIndex + 3] = 255
        }
        return rgba
    }

    if (image.data.length === pixelCount) {
        const rgba = new Uint8ClampedArray(pixelCount * 4)
        for (let index = 0; index < image.data.length; index += 1) {
            const targetIndex = index * 4
            const value = image.data[index]
            rgba[targetIndex] = value
            rgba[targetIndex + 1] = value
            rgba[targetIndex + 2] = value
            rgba[targetIndex + 3] = 255
        }
        return rgba
    }

    return null
}

function snapshotFromDecodedImage(
    image: PdfDecodedImageData | undefined,
): PdfImageSnapshot | null {
    if (!image || image.width <= 0 || image.height <= 0) {
        return null
    }

    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) {
        return null
    }

    if (image.bitmap) {
        context.drawImage(image.bitmap, 0, 0)
        return snapshotFromCanvas(canvas, 'decoded-image')
    }

    const bytes = toImageDataBytes(image)
    if (!bytes) {
        return null
    }

    const imageDataBytes = new Uint8ClampedArray(bytes.length)
    imageDataBytes.set(bytes)
    context.putImageData(
        new ImageData(imageDataBytes, image.width, image.height),
        0,
        0,
    )
    return snapshotFromCanvas(canvas, 'decoded-image')
}

async function getStoreObject(
    store: PdfImageObjectStore | undefined,
    key: string,
): Promise<unknown | null> {
    if (!store?.get) {
        return null
    }

    try {
        const value = store.get(key)
        if (value != null) {
            return value
        }
    } catch {
        // Fall through to callback-style lookup below.
    }

    return new Promise((resolve) => {
        let didResolve = false
        const finish = (value: unknown | null) => {
            if (didResolve) {
                return
            }
            didResolve = true
            resolve(value)
        }

        const timeoutId = window.setTimeout(() => finish(null), 250)
        try {
            store.get?.(key, (value) => {
                window.clearTimeout(timeoutId)
                finish(value)
            })
        } catch {
            window.clearTimeout(timeoutId)
            finish(null)
        }
    })
}

async function getDecodedImageFromPdfPage(
    pdfPage: PdfImageSnapshotPage,
    imageKey: string | undefined,
): Promise<PdfDecodedImageData | undefined> {
    if (!imageKey) {
        return undefined
    }

    const page = pdfPage as PdfPageWithObjectStores
    const objectValue =
        (await getStoreObject(page.objs, imageKey)) ??
        (await getStoreObject(page.commonObjs, imageKey))

    if (
        objectValue != null &&
        typeof objectValue === 'object' &&
        typeof (objectValue as { width?: unknown }).width === 'number' &&
        typeof (objectValue as { height?: unknown }).height === 'number'
    ) {
        return objectValue as PdfDecodedImageData
    }

    return undefined
}

function cropCanvasRegion(
    canvas: HTMLCanvasElement,
    viewportRect: PdfViewportRect,
    options: { paddingPx?: number } = {},
): PdfImageSnapshot | null {
    const displayWidth =
        canvas.clientWidth || Number.parseFloat(canvas.style.width)
    const displayHeight =
        canvas.clientHeight || Number.parseFloat(canvas.style.height)
    if (!displayWidth || !displayHeight) {
        return null
    }

    const scaleX = canvas.width / displayWidth
    const scaleY = canvas.height / displayHeight
    const paddingPx =
        Number.isFinite(options.paddingPx ?? NaN) &&
        (options.paddingPx ?? 0) > 0
            ? options.paddingPx!
            : 0
    const sourceX = Math.max(
        0,
        Math.floor((viewportRect.left - paddingPx) * scaleX),
    )
    const sourceY = Math.max(
        0,
        Math.floor((viewportRect.top - paddingPx) * scaleY),
    )
    const sourceRight = Math.min(
        canvas.width,
        Math.ceil(
            (viewportRect.left + viewportRect.width + paddingPx) * scaleX,
        ),
    )
    const sourceBottom = Math.min(
        canvas.height,
        Math.ceil(
            (viewportRect.top + viewportRect.height + paddingPx) * scaleY,
        ),
    )
    const sourceWidth = sourceRight - sourceX
    const sourceHeight = sourceBottom - sourceY
    if (sourceWidth <= 0 || sourceHeight <= 0) {
        return null
    }

    const outputCanvas = document.createElement('canvas')
    outputCanvas.width = sourceWidth
    outputCanvas.height = sourceHeight
    const context = outputCanvas.getContext('2d')
    if (!context) {
        return null
    }
    context.drawImage(
        canvas,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        0,
        0,
        sourceWidth,
        sourceHeight,
    )

    return snapshotFromCanvas(outputCanvas, 'canvas-crop')
}

export async function resolvePdfImageSnapshot(params: {
    pdfPage: PdfImageSnapshotPage
    region: PdfImageRegion
    pageCanvas: HTMLCanvasElement
    viewportRect: PdfViewportRect
    preferCanvasCrop?: boolean
    cropPaddingPx?: number
}): Promise<PdfImageSnapshot | null> {
    if (params.preferCanvasCrop) {
        const canvasSnapshot = cropCanvasRegion(
            params.pageCanvas,
            params.viewportRect,
            { paddingPx: params.cropPaddingPx },
        )
        if (canvasSnapshot) {
            return canvasSnapshot
        }
    }

    const inlineSnapshot = snapshotFromDecodedImage(params.region.imageData)
    if (inlineSnapshot) {
        return inlineSnapshot
    }

    const storedImage = await getDecodedImageFromPdfPage(
        params.pdfPage,
        params.region.imageKey,
    )
    const storedSnapshot = snapshotFromDecodedImage(storedImage)
    if (storedSnapshot) {
        return storedSnapshot
    }

    return cropCanvasRegion(params.pageCanvas, params.viewportRect)
}
