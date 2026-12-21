export interface ScraperServiceInterface {
    fetchJSON<T>(urlToScrape: string): Promise<T>
}
