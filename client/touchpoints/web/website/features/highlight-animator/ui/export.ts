import { type HighlightExportMediaServiceInterface } from '../services/export-media'
import { HighlightExportMediaService } from '../services/export-media'
export type HighlightAnimatorExportFormat =
    | 'png'
    | 'webp'
    | 'gif'
    | 'webm'
    | 'mp4'
export type HighlightAnimatorStyle =
    | 'chalk-underline'
    | 'cursor-select'
    | 'text-marker'
    | 'wiggly-marker'
export type HighlightAnimatorRect = {
    x: number
    y: number
    width: number
    height: number
}
export type HighlightAnimatorExportInput = {
    format: HighlightAnimatorExportFormat
    frameImageDataUrl: string
    highlightRects: HighlightAnimatorRect[]
    sourceUrl: string
    color: string
    textColor: string
    style: HighlightAnimatorStyle
    width: number
    height: number
    durationMs: number
    fps: number
}
const GIF_EXPORT_FPS = 12
const GIF_PALETTE_CHANNEL_VALUES = [0, 51, 102, 153, 204, 255]
const GIF_GLOBAL_COLOR_TABLE_SIZE = 256
const GIF_MIN_CODE_SIZE = 8
function getSafeFilename(input: HighlightAnimatorExportInput): string {
    let hostname = 'highlight'
    try {
        hostname = new URL(input.sourceUrl).hostname.replace(/^www\./, '')
    } catch {
        hostname = 'highlight'
    }
    return `${hostname}-highlight.${input.format}`
}
function drawRoundedRect(params: {
    context: CanvasRenderingContext2D
    x: number
    y: number
    width: number
    height: number
    radius: number
}): void {
    const { context, x, y, width, height, radius } = params
    const clampedRadius = Math.min(radius, width / 2, height / 2)
    context.beginPath()
    context.moveTo(x + clampedRadius, y)
    context.lineTo(x + width - clampedRadius, y)
    context.quadraticCurveTo(x + width, y, x + width, y + clampedRadius)
    context.lineTo(x + width, y + height - clampedRadius)
    context.quadraticCurveTo(
        x + width,
        y + height,
        x + width - clampedRadius,
        y + height,
    )
    context.lineTo(x + clampedRadius, y + height)
    context.quadraticCurveTo(x, y + height, x, y + height - clampedRadius)
    context.lineTo(x, y + clampedRadius)
    context.quadraticCurveTo(x, y, x + clampedRadius, y)
    context.closePath()
}
function drawWigglyLine(params: {
    context: CanvasRenderingContext2D
    x: number
    y: number
    width: number
    progress: number
    color: string
}): void {
    const { context, x, y, width, progress, color } = params
    const visibleWidth = width * progress
    const amplitude = 5
    const step = 12
    context.save()
    context.strokeStyle = color
    context.lineWidth = 8
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.globalAlpha = 0.85
    context.beginPath()
    for (let offset = 0; offset <= visibleWidth; offset += step) {
        const nextX = x + offset
        const nextY = y + Math.sin(offset / 9) * amplitude
        if (offset === 0) {
            context.moveTo(nextX, nextY)
        } else {
            context.lineTo(nextX, nextY)
        }
    }
    context.stroke()
    context.restore()
}
function drawScribbleSquiggle(params: {
    context: CanvasRenderingContext2D
    x: number
    y: number
    width: number
    height: number
    progress: number
    color: string
}): void {
    const { context, x, y, width, height, progress, color } = params
    const visibleWidth = width * progress
    const step = 7
    const amplitude = Math.max(4, height * 0.28)
    context.save()
    context.strokeStyle = color
    context.lineCap = 'round'
    context.lineJoin = 'round'
    ;[0, 5, 11].forEach((seed, index) => {
        context.globalAlpha = 0.42 - index * 0.08
        context.lineWidth = Math.max(3, height * (0.18 + index * 0.04))
        context.beginPath()
        for (let offset = 0; offset <= visibleWidth + step; offset += step) {
            const clampedOffset = Math.min(offset, visibleWidth)
            const direction = Math.floor((offset + seed) / step) % 2
            const sharpSwing = direction === 0 ? -amplitude : amplitude
            const jitter =
                Math.sin((x + offset + seed) * 0.91) * amplitude * 0.32 +
                Math.sin((y + offset + seed) * 0.37) * amplitude * 0.22
            const nextX = x + clampedOffset
            const nextY = y + height * 0.54 + sharpSwing + jitter
            if (offset === 0) {
                context.moveTo(nextX, nextY)
            } else {
                context.lineTo(nextX, nextY)
            }
        }
        context.stroke()
    })
    context.restore()
}
function drawImpreciseMarker(params: {
    context: CanvasRenderingContext2D
    x: number
    y: number
    width: number
    height: number
    color: string
}): void {
    const { context, x, y, width, height, color } = params
    context.save()
    context.fillStyle = color
    context.globalAlpha = 0.34
    drawRoundedRect({
        context,
        x,
        y: y + height * 0.05,
        width,
        height: height * 0.82,
        radius: height * 0.42,
    })
    context.fill()
    context.globalAlpha = 0.2
    drawRoundedRect({
        context,
        x: x + height * 0.08,
        y: y + height * 0.18,
        width: Math.max(0, width - height * 0.16),
        height: height * 0.6,
        radius: height * 0.3,
    })
    context.fill()
    context.restore()
}
function drawAnimatedHighlight(params: {
    context: CanvasRenderingContext2D
    input: HighlightAnimatorExportInput
    progress: number
}): void {
    const { context, input, progress } = params
    const rects = input.highlightRects.filter(
        (rect) => rect.width > 0 && rect.height > 0,
    )
    if (rects.length === 0) {
        return
    }
    const totalWidth = rects.reduce((sum, rect) => sum + rect.width, 0)
    let remainingWidth = totalWidth * progress
    context.save()
    for (const rect of rects) {
        const visibleWidth = Math.max(0, Math.min(rect.width, remainingWidth))
        remainingWidth -= rect.width
        if (visibleWidth <= 0) {
            continue
        }
        const markerPaddingX =
            input.style === 'text-marker'
                ? Math.max(8, rect.height * 0.38)
                : Math.max(3, rect.height * 0.16)
        const markerPaddingY = Math.max(2, rect.height * 0.12)
        const markerX = rect.x - markerPaddingX
        const markerY = rect.y - markerPaddingY
        const markerHeight = rect.height + markerPaddingY * 2
        if (input.style === 'chalk-underline') {
            drawWigglyLine({
                context,
                x: rect.x,
                y: rect.y + rect.height + markerPaddingY,
                width: rect.width,
                progress: visibleWidth / rect.width,
                color: input.color,
            })
        } else if (input.style === 'cursor-select') {
            context.fillStyle = input.color
            context.globalAlpha = 0.32
            drawRoundedRect({
                context,
                x: markerX,
                y: markerY,
                width: visibleWidth + markerPaddingX,
                height: markerHeight,
                radius: 3,
            })
            context.fill()
            context.globalAlpha = 1
            context.fillStyle = getComputedStyle(
                document.documentElement,
            ).getPropertyValue('--foreground')
            context.fillRect(
                rect.x + visibleWidth,
                markerY - 2,
                2,
                markerHeight + 4,
            )
        } else if (input.style === 'wiggly-marker') {
            drawScribbleSquiggle({
                context,
                x: markerX,
                y: markerY,
                width: rect.width + markerPaddingX * 2,
                height: markerHeight,
                progress: visibleWidth / rect.width,
                color: input.color,
            })
        } else {
            drawImpreciseMarker({
                context,
                x: markerX,
                y: markerY,
                width: visibleWidth + markerPaddingX * 2,
                height: markerHeight,
                color: input.color,
            })
        }
    }
    context.restore()
}
async function drawFrame(params: {
    canvas: HTMLCanvasElement
    context: CanvasRenderingContext2D
    frameImage: HTMLImageElement
    input: HighlightAnimatorExportInput
    progress: number
}): Promise<void> {
    params.context.clearRect(0, 0, params.canvas.width, params.canvas.height)
    params.context.drawImage(
        params.frameImage,
        0,
        0,
        params.canvas.width,
        params.canvas.height,
    )
    drawAnimatedHighlight({
        context: params.context,
        input: params.input,
        progress: params.progress,
    })
}
function createCanvas(input: HighlightAnimatorExportInput): {
    canvas: HTMLCanvasElement
    context: CanvasRenderingContext2D
} {
    const canvas = document.createElement('canvas')
    canvas.width = input.width
    canvas.height = input.height
    const context = canvas.getContext('2d')
    if (!context) {
        throw new Error('Canvas rendering is not available in this browser.')
    }
    return {
        canvas,
        context,
    }
}
function canvasToBlob(
    canvas: HTMLCanvasElement,
    mimeType: string,
): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error('Could not create export file.'))
                return
            }
            resolve(blob)
        }, mimeType)
    })
}
function writeAscii(bytes: number[], value: string): void {
    for (let index = 0; index < value.length; index += 1) {
        bytes.push(value.charCodeAt(index))
    }
}
function writeUint16(bytes: number[], value: number): void {
    bytes.push(value & 0xff, (value >> 8) & 0xff)
}
function createGifPalette(): number[] {
    const palette: number[] = []
    for (const red of GIF_PALETTE_CHANNEL_VALUES) {
        for (const green of GIF_PALETTE_CHANNEL_VALUES) {
            for (const blue of GIF_PALETTE_CHANNEL_VALUES) {
                palette.push(red, green, blue)
            }
        }
    }
    while (palette.length < GIF_GLOBAL_COLOR_TABLE_SIZE * 3) {
        palette.push(0, 0, 0)
    }
    return palette
}
const GIF_GLOBAL_COLOR_TABLE = createGifPalette()
function quantizeImageDataToPalette(imageData: ImageData): Uint8Array {
    const output = new Uint8Array(imageData.width * imageData.height)
    for (let pixelIndex = 0; pixelIndex < output.length; pixelIndex += 1) {
        const dataIndex = pixelIndex * 4
        const red = Math.min(
            5,
            Math.max(0, Math.round(imageData.data[dataIndex] / 51)),
        )
        const green = Math.min(
            5,
            Math.max(0, Math.round(imageData.data[dataIndex + 1] / 51)),
        )
        const blue = Math.min(
            5,
            Math.max(0, Math.round(imageData.data[dataIndex + 2] / 51)),
        )
        output[pixelIndex] = red * 36 + green * 6 + blue
    }
    return output
}
function lzwEncodeIndexedPixels(
    indexedPixels: Uint8Array,
    minCodeSize: number,
): number[] {
    const clearCode = 1 << minCodeSize
    const endCode = clearCode + 1
    let nextCode = endCode + 1
    let codeSize = minCodeSize + 1
    const bytes: number[] = []
    let bitBuffer = 0
    let bitCount = 0
    const writeCode = (code: number) => {
        bitBuffer |= code << bitCount
        bitCount += codeSize
        while (bitCount >= 8) {
            bytes.push(bitBuffer & 0xff)
            bitBuffer >>= 8
            bitCount -= 8
        }
    }
    const resetDictionary = () => {
        nextCode = endCode + 1
        codeSize = minCodeSize + 1
    }
    const dictionary = new Map<string, number>()
    const writePhrase = (phrase: string) => {
        writeCode(dictionary.get(phrase) ?? 0)
        // The decoder adds this entry only after it reads the current code.
        if (nextCode === 1 << codeSize && codeSize < 12) {
            codeSize += 1
        }
    }
    const initializeDictionary = () => {
        dictionary.clear()
        for (let index = 0; index < clearCode; index += 1) {
            dictionary.set(String.fromCharCode(index), index)
        }
        resetDictionary()
    }
    initializeDictionary()
    writeCode(clearCode)
    let phrase = String.fromCharCode(indexedPixels[0] ?? 0)
    for (let index = 1; index < indexedPixels.length; index += 1) {
        const character = String.fromCharCode(indexedPixels[index])
        const combined = phrase + character
        if (dictionary.has(combined)) {
            phrase = combined
            continue
        }
        writePhrase(phrase)
        if (nextCode < 4096) {
            dictionary.set(combined, nextCode)
            nextCode += 1
        } else {
            writeCode(clearCode)
            initializeDictionary()
        }
        phrase = character
    }
    writePhrase(phrase)
    writeCode(endCode)
    if (bitCount > 0) {
        bytes.push(bitBuffer & 0xff)
    }
    return bytes
}
function writeGifImageData(bytes: number[], indexedPixels: Uint8Array): void {
    bytes.push(GIF_MIN_CODE_SIZE)
    const compressedData = lzwEncodeIndexedPixels(
        indexedPixels,
        GIF_MIN_CODE_SIZE,
    )
    for (let index = 0; index < compressedData.length; index += 255) {
        const block = compressedData.slice(index, index + 255)
        bytes.push(block.length, ...block)
    }
    bytes.push(0)
}
async function exportGif(
    input: HighlightAnimatorExportInput,
    mediaService: HighlightExportMediaServiceInterface,
): Promise<Blob> {
    const { canvas, context } = createCanvas(input)
    const frameImage = await mediaService.loadImage(input.frameImageDataUrl)
    const gifFps = Math.min(input.fps, GIF_EXPORT_FPS)
    const frameCount = Math.max(
        2,
        Math.round((input.durationMs / 1000) * gifFps),
    )
    const frameDelay = Math.max(2, Math.round(100 / gifFps))
    const bytes: number[] = []
    writeAscii(bytes, 'GIF89a')
    writeUint16(bytes, canvas.width)
    writeUint16(bytes, canvas.height)
    bytes.push(0xf7, 0, 0)
    bytes.push(...GIF_GLOBAL_COLOR_TABLE)
    bytes.push(0x21, 0xff, 0x0b)
    writeAscii(bytes, 'NETSCAPE2.0')
    bytes.push(0x03, 0x01)
    writeUint16(bytes, 0)
    bytes.push(0)
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
        const progress = frameIndex / (frameCount - 1)
        await drawFrame({
            canvas,
            context,
            frameImage,
            input,
            progress,
        })
        const imageData = context.getImageData(
            0,
            0,
            canvas.width,
            canvas.height,
        )
        const indexedPixels = quantizeImageDataToPalette(imageData)
        bytes.push(0x21, 0xf9, 0x04, 0x04)
        writeUint16(bytes, frameDelay)
        bytes.push(0, 0)
        bytes.push(0x2c)
        writeUint16(bytes, 0)
        writeUint16(bytes, 0)
        writeUint16(bytes, canvas.width)
        writeUint16(bytes, canvas.height)
        bytes.push(0)
        writeGifImageData(bytes, indexedPixels)
    }
    bytes.push(0x3b)
    return new Blob([new Uint8Array(bytes)], {
        type: 'image/gif',
    })
}
async function exportImage(
    input: HighlightAnimatorExportInput,
    mediaService: HighlightExportMediaServiceInterface,
): Promise<Blob> {
    const { canvas, context } = createCanvas(input)
    const frameImage = await mediaService.loadImage(input.frameImageDataUrl)
    await drawFrame({
        canvas,
        context,
        frameImage,
        input,
        progress: 1,
    })
    const mimeType = input.format === 'webp' ? 'image/webp' : 'image/png'
    return canvasToBlob(canvas, mimeType)
}
async function exportVideo(
    input: HighlightAnimatorExportInput,
    mediaService: HighlightExportMediaServiceInterface,
): Promise<Blob> {
    if (input.format !== 'webm' && input.format !== 'mp4') {
        throw new Error('Unsupported video export format.')
    }
    const mimeType = mediaService.getSupportedVideoMimeType(input.format)
    if (!mimeType) {
        throw new Error(
            `${input.format.toUpperCase()} export is not supported by this browser.`,
        )
    }
    const { canvas, context } = createCanvas(input)
    const frameImage = await mediaService.loadImage(input.frameImageDataUrl)
    return mediaService.recordCanvas({
        canvas,
        mimeType,
        fps: input.fps,
        durationMs: input.durationMs,
        drawFrame: (progress) =>
            drawFrame({
                canvas,
                context,
                frameImage,
                input,
                progress,
            }),
    })
}
export async function exportHighlightAnimation(
    input: HighlightAnimatorExportInput,
    mediaService: HighlightExportMediaServiceInterface = new HighlightExportMediaService(),
): Promise<{
    blob: Blob
    filename: string
}> {
    const blob =
        input.format === 'png' || input.format === 'webp'
            ? await exportImage(input, mediaService)
            : input.format === 'gif'
              ? await exportGif(input, mediaService)
              : await exportVideo(input, mediaService)
    return {
        blob,
        filename: getSafeFilename(input),
    }
}
export function getVideoExportSupport(
    mediaService: HighlightExportMediaServiceInterface = new HighlightExportMediaService(),
): Record<'webm' | 'mp4', boolean> {
    return {
        webm: mediaService.getSupportedVideoMimeType('webm') != null,
        mp4: mediaService.getSupportedVideoMimeType('mp4') != null,
    }
}
