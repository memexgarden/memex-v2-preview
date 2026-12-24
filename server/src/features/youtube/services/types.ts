export interface YoutubeServiceInterface {
  fetchChannelAvatar(
    avatarUrl: string,
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; contentType: string }>;
}
