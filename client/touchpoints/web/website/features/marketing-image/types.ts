export interface MarketingImageServiceInterface {
    fetchImage(url: string): Promise<Response>
}
