export function getAttributeFromTag(
    tag: string,
    attrName: string,
): string | undefined {
    const pattern = new RegExp(`${attrName}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i')
    const match = tag.match(pattern)
    if (!match?.[2]) {
        return undefined
    }
    return match[2]
}
