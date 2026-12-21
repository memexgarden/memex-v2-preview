type Matrix = [number, number, number, number, number, number]

export type PdfImageRegionRect = {
    left: number
    top: number
    right: number
    bottom: number
}

export type PdfImageRegion = {
    imageIndex: number
    imageKey?: string
    imageData?: PdfDecodedImageData
    rect: PdfImageRegionRect
}

export type PdfDecodedImageData = {
    width: number
    height: number
    data?: Uint8ClampedArray | Uint8Array | null
    bitmap?: ImageBitmap | null
    kind?: number
}

type PdfOperatorList = {
    fnArray: number[]
    argsArray: unknown[][]
}

export const PDF_IMAGE_OPERATOR = {
    save: 10,
    restore: 11,
    transform: 12,
    paintImageMaskXObject: 83,
    paintImageXObject: 85,
    paintInlineImageXObject: 86,
} as const

type PdfPageWithOperatorList = {
    getOperatorList(): Promise<unknown>
}

const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0]
const MIN_IMAGE_REGION_SIZE = 8

function multiplyMatrix(left: Matrix, right: Matrix): Matrix {
    return [
        left[0] * right[0] + left[2] * right[1],
        left[1] * right[0] + left[3] * right[1],
        left[0] * right[2] + left[2] * right[3],
        left[1] * right[2] + left[3] * right[3],
        left[0] * right[4] + left[2] * right[5] + left[4],
        left[1] * right[4] + left[3] * right[5] + left[5],
    ]
}

function isMatrix(value: unknown[]): value is Matrix {
    return value.length === 6 && value.every((item) => typeof item === 'number')
}

function applyMatrixToPoint(matrix: Matrix, x: number, y: number) {
    return {
        x: matrix[0] * x + matrix[2] * y + matrix[4],
        y: matrix[1] * x + matrix[3] * y + matrix[5],
    }
}

function rectFromUnitImage(matrix: Matrix): PdfImageRegionRect | null {
    const points = [
        applyMatrixToPoint(matrix, 0, 0),
        applyMatrixToPoint(matrix, 1, 0),
        applyMatrixToPoint(matrix, 0, 1),
        applyMatrixToPoint(matrix, 1, 1),
    ]
    const left = Math.min(...points.map((point) => point.x))
    const right = Math.max(...points.map((point) => point.x))
    const bottom = Math.min(...points.map((point) => point.y))
    const top = Math.max(...points.map((point) => point.y))

    if (
        right - left < MIN_IMAGE_REGION_SIZE ||
        top - bottom < MIN_IMAGE_REGION_SIZE
    ) {
        return null
    }

    return { left, top, right, bottom }
}

function getImageKey(args: unknown[]): string | undefined {
    const [firstArg] = args
    return typeof firstArg === 'string' ? firstArg : undefined
}

function getInlineImageData(args: unknown[]): PdfDecodedImageData | undefined {
    const [firstArg] = args
    if (
        firstArg == null ||
        typeof firstArg !== 'object' ||
        typeof (firstArg as { width?: unknown }).width !== 'number' ||
        typeof (firstArg as { height?: unknown }).height !== 'number'
    ) {
        return undefined
    }

    return firstArg as PdfDecodedImageData
}

export function extractPdfImageRegionsFromOperatorList(
    operatorList: PdfOperatorList,
): PdfImageRegion[] {
    const regions: PdfImageRegion[] = []
    const transformStack: Matrix[] = []
    let currentTransform: Matrix = [...IDENTITY_MATRIX]

    for (let index = 0; index < operatorList.fnArray.length; index += 1) {
        const operation = operatorList.fnArray[index]
        const args = operatorList.argsArray[index] ?? []

        if (operation === PDF_IMAGE_OPERATOR.save) {
            transformStack.push([...currentTransform])
            continue
        }

        if (operation === PDF_IMAGE_OPERATOR.restore) {
            currentTransform = transformStack.pop() ?? [...IDENTITY_MATRIX]
            continue
        }

        if (operation === PDF_IMAGE_OPERATOR.transform && isMatrix(args)) {
            currentTransform = multiplyMatrix(currentTransform, args)
            continue
        }

        if (
            operation !== PDF_IMAGE_OPERATOR.paintImageXObject &&
            operation !== PDF_IMAGE_OPERATOR.paintInlineImageXObject &&
            operation !== PDF_IMAGE_OPERATOR.paintImageMaskXObject
        ) {
            continue
        }

        const rect = rectFromUnitImage(currentTransform)
        if (!rect) {
            continue
        }

        regions.push({
            imageIndex: regions.length + 1,
            imageKey: getImageKey(args),
            imageData:
                operation === PDF_IMAGE_OPERATOR.paintInlineImageXObject ||
                operation === PDF_IMAGE_OPERATOR.paintImageMaskXObject
                    ? getInlineImageData(args)
                    : undefined,
            rect,
        })
    }

    return regions
}

export async function extractPdfImageRegions(
    pdfPage: PdfPageWithOperatorList,
): Promise<PdfImageRegion[]> {
    const operatorList =
        (await pdfPage.getOperatorList()) as unknown as PdfOperatorList
    return extractPdfImageRegionsFromOperatorList(operatorList)
}
