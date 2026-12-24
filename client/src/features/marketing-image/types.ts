export interface MarketingImageServiceInterface {
  fetchImage(url: string, signal: AbortSignal): Promise<Response>;
}
