import type { ScraperServiceInterface } from '../types'

export type { ScraperServiceInterface } from '../types'

export class ScraperService implements ScraperServiceInterface {
    async fetchJSON<T>(_urlToScrape: string): Promise<T> {
        throw new Error(
            'Social acquisition must be supplied by the configured social-provider adapter',
        )
    }
}
