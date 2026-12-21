export type RGBAColor = {
    r: number
    g: number
    b: number
    a: number
}

export interface HighlightColor {
    color: RGBAColor
    id: string
    label: string | null
}

export function array2RGBA(array: [number, number, number, number]): string {
    return `rgba(${array[0]}, ${array[1]}, ${array[2]}, ${array[3]})`
}

export function array2RGBAObject(
    array: [number, number, number, number],
): RGBAColor {
    return {
        r: array[0],
        g: array[1],
        b: array[2],
        a: array[3],
    }
}
export function RGBAobjectToString(rgbaObject: RGBAColor): string {
    return `rgba(${rgbaObject.r}, ${rgbaObject.g}, ${rgbaObject.b}, ${rgbaObject.a})`
}
export function RGBAStringToObject(rgbaString: string): RGBAColor {
    let rgbaArray = rgbaString
        .substring(5, rgbaString.length - 1)
        .split(',')
        .map(Number)
    return {
        r: rgbaArray[0],
        g: rgbaArray[1],
        b: rgbaArray[2],
        a: rgbaArray[3],
    }
}

export async function modifyDomHighlightColor(
    highlight: Element,
    color: HighlightColor,
) {
    highlight.setAttribute(
        'style',
        `background-color:${RGBAobjectToString(color.color)};`,
    )
    highlight.setAttribute('highlightcolor', color.id)
}

export function RGBAobject2array(rgba: RGBAColor) {
    return [rgba.r, rgba.g, rgba.b, rgba.a]
}

export function RGBA2array(rgba: string) {
    let rgbaArray = rgba
        .substring(5, rgba.length - 1)
        .split(',')
        .map(Number)
    if (rgbaArray[3] === undefined) {
        rgbaArray[3] = 1
    }
    return rgbaArray
}
