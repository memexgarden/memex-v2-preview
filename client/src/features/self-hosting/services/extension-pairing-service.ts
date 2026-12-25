import { memexCreatePairingCodeResponseSchema } from "@app/common/features/self-hosting/utils/pairing";
import { createServerError } from "../utils/server-error";
import type { ExtensionPairingServiceInterface } from "../types";

export class ExtensionPairingService implements ExtensionPairingServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  async createCode({
    publicOrigin,
    extensionId,
    instanceId,
    nonce,
    session,
  }: Parameters<ExtensionPairingServiceInterface["createCode"]>[0]) {
    const response = await this.deps.fetch(
      `${publicOrigin}/api/auth/extension-pairing/code`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          extensionId,
          instanceId,
          nonce,
          session: {
            accessToken: session.accessToken,
            refreshToken: session.refreshToken,
            expiresAt: session.expiresAt,
          },
        }),
      },
    );
    if (!response.ok) {
      throw createServerError(
        "The Memex server could not connect the extension. Try again.",
        { code: "PAIRING_CODE_REFUSED", status: response.status },
      );
    }
    return memexCreatePairingCodeResponseSchema.parse(await response.json());
  }
}
