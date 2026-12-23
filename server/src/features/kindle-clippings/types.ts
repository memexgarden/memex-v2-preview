export interface KindleClippingsServiceInterface {
  isReachableImageUrl(url: string): Promise<boolean>;
}
