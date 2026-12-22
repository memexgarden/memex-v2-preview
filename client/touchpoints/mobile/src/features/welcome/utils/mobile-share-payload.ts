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
