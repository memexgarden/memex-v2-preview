import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";

/** A video's thumbnail is a global image asset keyed by the video's entity id. */
export const getRumbleVideoThumbnailAssetPath = (assetId: string): string =>
  getGlobalImageAssetStoragePath(assetId);

export const getRumbleChannelAvatarAssetPath = (
  channelContentId: string,
): string => `avatars/rumble-channel/${channelContentId.trim()}`;
