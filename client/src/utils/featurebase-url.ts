export const FEATUREBASE_HELP_URL = 'https://help.memex.garden/'
/** The Featurebase board for bug reports and feature requests: a plain page, with no chat. */
export const FEATUREBASE_FEEDBACK_URL = 'https://feedback.memex.garden/'

export function hasFeaturebaseJwtToken(jwtToken?: string | null): boolean {
    return typeof jwtToken === 'string' && jwtToken.trim().length > 0
}

export function getFeaturebaseHelpUrl(params?: {
    jwtToken?: string | null
    theme?: 'dark' | 'light'
}): string {
    const url = new URL(FEATUREBASE_HELP_URL)
    const jwtToken = params?.jwtToken?.trim()

    if (jwtToken && hasFeaturebaseJwtToken(jwtToken)) {
        url.searchParams.set('jwt', jwtToken)
    }
    if (params?.theme) {
        url.searchParams.set('theme', params.theme)
    }

    return url.toString()
}

export function getFeaturebaseFeedbackUrl(params?: {
    jwtToken?: string | null
}): string {
    const url = new URL(FEATUREBASE_FEEDBACK_URL)
    const jwtToken = params?.jwtToken?.trim()

    if (jwtToken && hasFeaturebaseJwtToken(jwtToken)) {
        url.searchParams.set('jwt', jwtToken)
    }

    return url.toString()
}
