export const MOBILE_PENDING_SHARE_STORAGE_KEY =
  "memex-mobile-pending-share-url";

export const MOBILE_SHARE_EVENT_NAME = "memex-mobile-share";

export const MOBILE_SHARE_WINDOW_KEY = "__MEMEX_MOBILE_PENDING_SHARE__";

export type MobileSharedPayloadItem =
  | {
      kind: "url";
      value: string;
      placeholderId?: string;
      recipientUserId?: string;
    }
  | {
      kind: "image";
      value: string;
      fileName?: string;
      mimeType?: string;
      placeholderId?: string;
      recipientUserId?: string;
    }
  | {
      kind: "image-placeholder";
      id: string;
      fileName?: string;
    }
  | {
      kind: "image-cancelled";
      id: string;
    };

export type MobileSharedPayload = {
  items: MobileSharedPayloadItem[];
  nonce: string | null;
  savedAt: number;
};

export const buildMobileSharedPayload = (params: {
  items: MobileSharedPayloadItem[];
  shareNonce?: string;
}): MobileSharedPayload | null => {
  if (params.items.length === 0) {
    return null;
  }

  return {
    items: params.items,
    nonce: params.shareNonce ?? null,
    savedAt: Date.now(),
  };
};
