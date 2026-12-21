export interface PdfXmpMetadata {
    title?: string
    authors: string[]
    keywords?: string
    description?: string
    date?: string
    modifiedDate?: string
    creator?: string
    producer?: string
    pdfFileMetadata: Record<string, string | undefined>
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false })
const LATIN1_DECODER = new TextDecoder('latin1')
const XML_NAMED_ENTITIES: Record<string, string> = {
    lt: '<',
    gt: '>',
    amp: '&',
    quot: '"',
    apos: "'",
}

export function extractPdfXmpMetadataFromBytes(
    bytes: Uint8Array,
): PdfXmpMetadata | null {
    const xmpPacket = extractPdfXmpPacket(bytes)
    if (!xmpPacket) {
        return null
    }

    const title = extractXmpTextValue(xmpPacket, 'dc:title')
    const authors =
        extractXmpListValues(xmpPacket, 'dc:creator') ??
        normalizeList(extractXmpTextValue(xmpPacket, 'pdf:Author'))
    const subjectValues = extractXmpListValues(xmpPacket, 'dc:subject')
    const keywords =
        extractXmpTextValue(xmpPacket, 'pdf:Keywords') ??
        (subjectValues ? subjectValues.join(', ') : undefined)
    const description = extractXmpTextValue(xmpPacket, 'dc:description')
    const date =
        extractXmpTextValue(xmpPacket, 'xmp:CreateDate') ??
        extractXmpTextValue(xmpPacket, 'xmp:MetadataDate')
    const modifiedDate = extractXmpTextValue(xmpPacket, 'xmp:ModifyDate')
    const creator = extractXmpTextValue(xmpPacket, 'xmp:CreatorTool')
    const producer = extractXmpTextValue(xmpPacket, 'pdf:Producer')

    if (
        !title &&
        authors.length === 0 &&
        !keywords &&
        !description &&
        !date &&
        !modifiedDate &&
        !creator &&
        !producer
    ) {
        return null
    }

    return {
        title,
        authors,
        keywords,
        description,
        date,
        modifiedDate,
        creator,
        producer,
        pdfFileMetadata: {
            Title: title,
            Author: authors.length ? authors.join(', ') : undefined,
            Subject: description,
            Keywords: keywords,
            Creator: creator,
            Producer: producer,
            CreationDate: date,
            ModDate: modifiedDate,
        },
    }
}

export function extractPdfXmpPacket(bytes: Uint8Array): string | null {
    const latin1Text = LATIN1_DECODER.decode(bytes)
    const packetRange =
        findTagRange(latin1Text, 'x:xmpmeta') ??
        findTagRange(latin1Text, 'rdf:RDF')
    if (!packetRange) {
        return null
    }

    const packetBytes = bytes.slice(packetRange.start, packetRange.end)
    return UTF8_DECODER.decode(packetBytes)
}

function findTagRange(
    text: string,
    tagName: string,
): { start: number; end: number } | null {
    const startPattern = new RegExp(`<${escapeRegExp(tagName)}\\b[^>]*>`, 'i')
    const startMatch = startPattern.exec(text)
    if (!startMatch) {
        return null
    }

    const closeTag = `</${tagName}>`
    const closeIndex = text
        .toLowerCase()
        .indexOf(
            closeTag.toLowerCase(),
            startMatch.index + startMatch[0].length,
        )
    if (closeIndex === -1) {
        return null
    }

    return {
        start: startMatch.index,
        end: closeIndex + closeTag.length,
    }
}

function extractXmpTextValue(
    xmpPacket: string,
    tagName: string,
): string | undefined {
    const body = extractTagBody(xmpPacket, tagName)
    if (!body) {
        return undefined
    }

    const listValues = extractRdfListValues(body)
    if (listValues.length > 0) {
        return listValues[0]
    }

    return normalizeText(stripXmlTags(body))
}

function extractXmpListValues(
    xmpPacket: string,
    tagName: string,
): string[] | undefined {
    const body = extractTagBody(xmpPacket, tagName)
    if (!body) {
        return undefined
    }

    const values = extractRdfListValues(body)
    if (values.length > 0) {
        return values
    }

    return normalizeList(normalizeText(stripXmlTags(body)))
}

function extractTagBody(
    xmpPacket: string,
    tagName: string,
): string | undefined {
    const tagPattern = new RegExp(
        `<${escapeRegExp(tagName)}\\b[^>]*>([\\s\\S]*?)</${escapeRegExp(
            tagName,
        )}>`,
        'i',
    )
    const match = tagPattern.exec(xmpPacket)
    return match?.[1]
}

function extractRdfListValues(xml: string): string[] {
    return [...xml.matchAll(/<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/gi)]
        .map((match) => normalizeText(stripXmlTags(match[1])))
        .filter((value): value is string => Boolean(value))
}

function stripXmlTags(value: string): string {
    return value.replace(/<[^>]+>/g, ' ')
}

function normalizeText(value: string): string | undefined {
    const decoded = decodeXmlEntities(value).replace(/\s+/g, ' ').trim()
    return decoded.length > 0 ? decoded : undefined
}

function normalizeList(value?: string): string[] {
    if (!value) {
        return []
    }

    return value
        .split(/\s*(?:,|;|\band\b)\s*/i)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
}

function decodeXmlEntities(value: string): string {
    return value.replace(
        /&(lt|gt|amp|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/g,
        (reference, entity: string) => {
            if (!entity.startsWith('#')) return XML_NAMED_ENTITIES[entity]

            const codePoint = entity.startsWith('#x')
                ? Number.parseInt(entity.slice(2), 16)
                : Number.parseInt(entity.slice(1), 10)
            const isXmlCharacter =
                codePoint === 0x9 ||
                codePoint === 0xa ||
                codePoint === 0xd ||
                (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
                (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
                (codePoint >= 0x10000 && codePoint <= 0x10ffff)
            return isXmlCharacter ? String.fromCodePoint(codePoint) : reference
        },
    )
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
