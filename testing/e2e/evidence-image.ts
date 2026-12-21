import type { Browser } from '@e2e-dev/web'
import sharp from 'sharp'

// Type aliases, not interfaces: `browser.evaluate` takes and returns JSON.
/** A rectangle in CSS pixels of the viewport. */
export type Box = {
    x: number
    y: number
    width: number
    height: number
}

/**
 * What a reviewer measures instead of image pixels: the element's box and
 * its computed spacing, borders, outline, radius, colours and font. Each
 * four-sided value is "top right bottom left", as CSS writes it.
 */
export type Measurement = {
    box: Box
    /** False when no element at the box's centre had that box; then the values are of the element at the centre. */
    matched: boolean
    element: string
    padding: string
    gap: string
    border: { width: string; style: string; color: string }
    outline: { width: string; style: string; color: string; offset: string }
    borderRadius: string
    background: string
    color: string
    font: string
}

/** Context kept around a cropped element, so its outline and shadow show. */
const CROP_MARGIN = 8

/** The part of the viewport a capture keeps: the element with a margin, or all of it. */
export function cropRegion(box: Box | null, viewport: Box): Box {
    if (!box) return viewport
    const x = Math.max(0, Math.floor(box.x - CROP_MARGIN))
    const y = Math.max(0, Math.floor(box.y - CROP_MARGIN))
    const right = Math.min(
        viewport.width,
        Math.ceil(box.x + box.width + CROP_MARGIN),
    )
    const bottom = Math.min(
        viewport.height,
        Math.ceil(box.y + box.height + CROP_MARGIN),
    )
    if (right <= x || bottom <= y) {
        throw new Error(
            'The evidence target is outside the viewport: bring it into view in the scenario before the capture.',
        )
    }
    return { x, y, width: right - x, height: bottom - y }
}

/**
 * Writes `region` of a viewport screenshot at `scale` CSS pixels per image
 * pixel. A screenshot taken at a device scale factor above 1 is reduced to
 * CSS pixels first, so a picture is never larger than the page drew it.
 */
export async function writeScaledCrop(options: {
    screenshot: string
    out: string
    region: Box
    viewport: Box
    scale: number
}): Promise<{ width: number; height: number }> {
    const image = sharp(options.screenshot)
    const { width: imageWidth = options.viewport.width } =
        await image.metadata()
    const density = imageWidth / options.viewport.width
    const width = Math.max(1, Math.round(options.region.width * options.scale))
    const height = Math.max(
        1,
        Math.round(options.region.height * options.scale),
    )
    await image
        .extract({
            left: Math.round(options.region.x * density),
            top: Math.round(options.region.y * density),
            width: Math.round(options.region.width * density),
            height: Math.round(options.region.height * density),
        })
        .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
        .png()
        .toFile(options.out)
    return { width, height }
}

/** Measures the element at each box (see Measurement), in the current theme. */
export async function measure(
    browser: Browser,
    boxes: Record<string, Box>,
): Promise<Record<string, Measurement>> {
    // No named helpers inside: the function is sent to the page as source.
    return browser.evaluate((wanted: Record<string, Box>) => {
        const result: Record<string, Measurement> = {}
        for (const [name, box] of Object.entries(wanted)) {
            const x = box.x + box.width / 2
            const y = box.y + box.height / 2
            let deepest = document.elementFromPoint(x, y)
            while (deepest?.shadowRoot) {
                const inner = deepest.shadowRoot.elementFromPoint(x, y)
                if (!inner || inner === deepest) break
                deepest = inner
            }
            if (!deepest) continue
            let match: Element | null = null
            for (let node: Element | null = deepest; node; ) {
                const rect = node.getBoundingClientRect()
                if (
                    Math.abs(rect.x - box.x) <= 1.5 &&
                    Math.abs(rect.y - box.y) <= 1.5 &&
                    Math.abs(rect.width - box.width) <= 1.5 &&
                    Math.abs(rect.height - box.height) <= 1.5
                ) {
                    match = node
                    break
                }
                const root = node.getRootNode()
                node =
                    node.parentElement ??
                    (root instanceof ShadowRoot ? root.host : null)
            }
            const element = match ?? deepest
            const style = getComputedStyle(element)
            const sides: Record<string, string> = {}
            for (const property of [
                'padding-*',
                'border-*-width',
                'border-*-style',
                'border-*-color',
            ]) {
                sides[property] = ['top', 'right', 'bottom', 'left']
                    .map((side) =>
                        style.getPropertyValue(property.replace('*', side)),
                    )
                    .join(' ')
            }
            result[name] = {
                box,
                matched: match !== null,
                element:
                    element.tagName.toLowerCase() +
                    (element.getAttribute('role')
                        ? `[role=${element.getAttribute('role')}]`
                        : ''),
                padding: sides['padding-*']!,
                gap: `${style.rowGap} ${style.columnGap}`,
                border: {
                    width: sides['border-*-width']!,
                    style: sides['border-*-style']!,
                    color: sides['border-*-color']!,
                },
                outline: {
                    width: style.outlineWidth,
                    style: style.outlineStyle,
                    color: style.outlineColor,
                    offset: style.outlineOffset,
                },
                borderRadius: style.borderRadius,
                background: style.backgroundColor,
                color: style.color,
                font: `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily.split(',')[0]}`,
            }
        }
        return result
    }, boxes)
}
