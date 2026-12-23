export interface YoutubeServiceInterface {
  fetchChannelAvatar(
    avatarUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }>;
}
