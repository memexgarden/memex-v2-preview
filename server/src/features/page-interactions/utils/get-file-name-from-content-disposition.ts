export function getFileNameFromContentDisposition(
    contentDisposition?: string,
): string | undefined {
    const utf8Match = contentDisposition?.match(/filename\*=UTF-8''([^;]+)/i)
    if (utf8Match?.[1]) {
        return decodeURIComponent(utf8Match[1]).trim() || undefined
    }

    const quotedMatch = contentDisposition?.match(/filename="([^"]+)"/i)
    if (quotedMatch?.[1]) {
        return quotedMatch[1].trim() || undefined
    }

    const bareMatch = contentDisposition?.match(/filename=([^;]+)/i)
    return bareMatch?.[1]?.trim() || undefined
}
