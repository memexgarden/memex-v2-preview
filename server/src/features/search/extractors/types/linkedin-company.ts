import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

const firstTrimmedString = (
    row: Record<string, unknown>,
    keys: string[],
): string => {
    for (const key of keys) {
        const value = toTrimmedString(row[key])
        if (value) {
            return value
        }
    }

    return ''
}

export function extractLinkedInCompanyFields(row: Record<string, unknown>): {
    name: string
    slogan: string
    about: string
    industry: string
    headquarters: string
    organizationType: string
} {
    return {
        name: firstTrimmedString(row, ['name', 'title', 'author_name']),
        slogan: firstTrimmedString(row, ['slogan', 'tagline']),
        about: firstTrimmedString(row, [
            'about',
            'about_us',
            'aboutUs',
            'description',
        ]),
        industry: firstTrimmedString(row, ['industry']),
        headquarters: firstTrimmedString(row, ['headquarters']),
        organizationType: firstTrimmedString(row, [
            'organization_type',
            'organizationType',
            'company_type',
            'companyType',
        ]),
    }
}

export function extractLinkedInCompanyFtsText(
    row: Record<string, unknown>,
): string {
    const fields = extractLinkedInCompanyFields(row)

    return joinNonEmptyParts([
        fields.name,
        fields.slogan,
        fields.about,
        fields.industry,
        fields.headquarters,
        fields.organizationType,
    ])
}

export function extractLinkedInCompanyEmbedText(
    row: Record<string, unknown>,
): string {
    return extractLinkedInCompanyFtsText(row)
}

export function extractLinkedInCompanyEmbeddingTexts(
    row: Record<string, unknown>,
): {
    nameText: string
    descriptionText: string
    companyFactsText: string
} {
    const fields = extractLinkedInCompanyFields(row)

    return {
        nameText: fields.name,
        descriptionText: joinNonEmptyParts([fields.slogan, fields.about]),
        companyFactsText: joinNonEmptyParts([
            fields.industry ? `Industry: ${fields.industry}` : '',
            fields.headquarters ? `Headquarters: ${fields.headquarters}` : '',
            fields.organizationType ? `Type: ${fields.organizationType}` : '',
        ]),
    }
}
