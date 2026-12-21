const DEFAULT_MARKETPLACE_DOMAIN = 'amazon.com'
const FETCH_TIMEOUT_MS = 15_000

export function normalizeMarketplaceDomain(value?: string | null): string {
    const trimmed = (value ?? DEFAULT_MARKETPLACE_DOMAIN).trim().toLowerCase()
    try {
        return new URL(
            trimmed.includes('://') ? trimmed : `https://${trimmed}`,
        ).hostname.replace(/^www\./, '')
    } catch {
        return trimmed.replace(/^www\./, '') || DEFAULT_MARKETPLACE_DOMAIN
    }
}

const KINDLE_MARKETPLACE_DOMAINS = new Set([
    'amazon.ae',
    'amazon.ca',
    'amazon.cn',
    'amazon.co.jp',
    'amazon.co.uk',
    'amazon.com',
    'amazon.com.au',
    'amazon.com.be',
    'amazon.com.br',
    'amazon.com.mx',
    'amazon.com.tr',
    'amazon.de',
    'amazon.eg',
    'amazon.es',
    'amazon.fr',
    'amazon.ie',
    'amazon.in',
    'amazon.it',
    'amazon.nl',
    'amazon.pl',
    'amazon.sa',
    'amazon.se',
    'amazon.sg',
])

export function isKindleMarketplaceDomain(domain: string): boolean {
    return KINDLE_MARKETPLACE_DOMAINS.has(normalizeMarketplaceDomain(domain))
}

export interface KindleImportHttpServiceInterface {
    getNotebookUrl(marketplaceDomain: string): string
    getDigitalLibraryUrls(marketplaceDomain: string): string[]
    getKindleLibraryUrl(marketplaceDomain: string): string
    fetchLibrarySearchPage(params: {
        marketplaceDomain: string
        paginationToken?: string
    }): Promise<string>
    fetchNotebookPage(marketplaceDomain: string): Promise<string>
    fetchDigitalLibraryPage(url: string): Promise<string>
}

export class KindleImportHttpService implements KindleImportHttpServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    getNotebookUrl(marketplaceDomain: string): string {
        return `https://read.${normalizeMarketplaceDomain(marketplaceDomain)}/notebook`
    }

    getDigitalLibraryUrls(marketplaceDomain: string): string[] {
        const domain = normalizeMarketplaceDomain(marketplaceDomain)
        return [
            `https://www.${domain}/hz/mycd/digital-console/contentlist/booksAll/dateDsc/`,
            `https://www.${domain}/gp/digital/fiona/manage`,
            `https://www.${domain}/gp/digital/your-account/order-summary.html`,
            `https://read.${domain}/kindle-library/search?query=&libraryType=BOOKS`,
        ]
    }

    getKindleLibraryUrl(marketplaceDomain: string): string {
        return `https://read.${normalizeMarketplaceDomain(marketplaceDomain)}/kindle-library`
    }

    fetchLibrarySearchPage(
        params: Parameters<
            KindleImportHttpServiceInterface['fetchLibrarySearchPage']
        >[0],
    ): Promise<string> {
        const url = new URL(
            `https://read.${normalizeMarketplaceDomain(params.marketplaceDomain)}/kindle-library/search`,
        )
        url.searchParams.set('query', '')
        url.searchParams.set('libraryType', 'BOOKS')
        url.searchParams.set('sortType', 'recency')
        url.searchParams.set('querySize', '50')
        if (params.paginationToken) {
            url.searchParams.set('paginationToken', params.paginationToken)
        }
        return this.fetchText(url.toString())
    }

    fetchNotebookPage(marketplaceDomain: string): Promise<string> {
        return this.fetchText(this.getNotebookUrl(marketplaceDomain))
    }

    fetchDigitalLibraryPage(url: string): Promise<string> {
        return this.fetchText(url)
    }

    private async fetchText(url: string): Promise<string> {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
        try {
            const response = await this.fetch(url, {
                credentials: 'include',
                signal: controller.signal,
                headers: {
                    accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
                },
            })
            if (response.status === 401 || response.status === 403) {
                throw new Error('Kindle session is not authorized')
            }
            if (!response.ok) {
                throw new Error(`Kindle request failed (${response.status})`)
            }
            return await response.text()
        } finally {
            clearTimeout(timeout)
        }
    }
}
