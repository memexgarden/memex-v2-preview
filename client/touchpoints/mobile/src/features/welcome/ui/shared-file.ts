import { Effect } from "effect";
import type { ShareIntent, ShareIntentFile } from "expo-share-intent";
import { getSharedHttpUrlFromShareIntent } from "./mobile-share-intent";
import type { NativeSharedFileServiceInterface } from "../services/types";
import type { MobileSharedPayloadItem } from "../utils/mobile-share-payload";

const MAX_CONCURRENT_IMAGE_READS = 2;

const isImageShareFile = (file: ShareIntentFile): boolean =>
  file.mimeType?.startsWith("image/") ?? false;

export function extractForwardableShareItems(
  shareIntent: ShareIntent,
  fileService: NativeSharedFileServiceInterface,
): Effect.Effect<MobileSharedPayloadItem[]> {
  return Effect.gen(function* () {
    const items: MobileSharedPayloadItem[] = [];
    const intentUrl = getSharedHttpUrlFromShareIntent(shareIntent);
    if (intentUrl) items.push({ kind: "url", value: intentUrl });
    const images = yield* Effect.forEach(
      shareIntent.files ?? [],
      (file) => {
        if (!isImageShareFile(file) || !file.path) return Effect.succeed(null);
        return Effect.match(fileService.readAsDataUrl(file.path), {
          onFailure: () => null,
          onSuccess: (value): MobileSharedPayloadItem => ({
            kind: "image",
            value,
            fileName: file.fileName,
            mimeType: file.mimeType || undefined,
          }),
        });
      },
      { concurrency: MAX_CONCURRENT_IMAGE_READS },
    );
    for (const image of images) if (image) items.push(image);
    return items;
  });
}
