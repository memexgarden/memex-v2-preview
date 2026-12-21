import { SafeOutboundRequestService } from '../../../services/safe-outbound-request-service'
import type { SafeOutboundResponse } from '../../../utils/outbound-request-safety'
import { LinkedInPublicPostFetchError } from '../types'
import type {
    LinkedInPostAcquisition,
    LinkedInCompanyAcquisition,
    LinkedInServiceInterface,
} from '../types'

const LINKEDIN_PUBLIC_FETCH_TIMEOUT_MS = 8_000
const LINKEDIN_PUBLIC_FETCH_MAX_BYTES = 5 * 1024 * 1024
const LINKEDIN_PUBLIC_FETCH_HEADERS = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
}

export class LinkedInService implements LinkedInServiceInterface {
    private readonly outbound: SafeOutboundRequestService

    constructor(fetch: typeof globalThis.fetch) {
        this.outbound = new SafeOutboundRequestService(fetch)
    }

    async fetchPublicPost(_url: string): Promise<LinkedInPostAcquisition> {
        throw new LinkedInPublicPostFetchError({
            reason: 'network-error',
            url: _url,
            cause: new Error('LinkedIn posts require the Memex Social API'),
        })
    }

    async fetchPublicCompany(url: string): Promise<LinkedInCompanyAcquisition> {
        throw new LinkedInPublicPostFetchError({
            reason: 'network-error',
            url,
            cause: new Error('LinkedIn companies require the Memex Social API'),
        })
    }

    async fetchPublicPostHtml(url: string): Promise<string> {
        let response: SafeOutboundResponse
        try {
            response = await this.outbound.fetchText(url, {
                allowedProtocols: ['http:', 'https:'],
                headers: LINKEDIN_PUBLIC_FETCH_HEADERS,
                maxResponseBytes: LINKEDIN_PUBLIC_FETCH_MAX_BYTES,
                timeoutMs: LINKEDIN_PUBLIC_FETCH_TIMEOUT_MS,
            })
        } catch (error) {
            throw new LinkedInPublicPostFetchError({
                reason:
                    error instanceof Error && error.name === 'AbortError'
                        ? 'timeout'
                        : 'network-error',
                url,
                cause: error,
            })
        }

        if (response.status < 200 || response.status >= 300) {
            throw new LinkedInPublicPostFetchError({
                reason: 'http-status',
                status: response.status,
                url,
            })
        }

        return response.body
    }
}
