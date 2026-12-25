import { memexCreatePairingCodeResponseSchema } from "@app/common/features/self-hosting/utils/pairing";
import type { ExtensionPairingServiceInterface } from "../types";
import { limitRequest } from "../utils/limit-request";

export class ExtensionPairingService implements ExtensionPairingServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  createCode({
    publicOrigin,
    extensionId,
    instanceId,
    nonce,
    session,
  }: Parameters<ExtensionPairingServiceInterface["createCode"]>[0]) {
    return limitRequest(async (signal) => {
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
          signal,
        },
      );
      if (!response.ok) {
        throw new Error(
          `The server rejected pairing (HTTP ${response.status})`,
        );
      }
      return memexCreatePairingCodeResponseSchema.parse(await response.json());
    });
  }
}
