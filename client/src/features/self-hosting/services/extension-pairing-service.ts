import { Effect } from "effect";
import { memexCreatePairingCodeResponseSchema } from "@app/common/features/self-hosting/utils/pairing";
import type { ExtensionPairingServiceInterface } from "../types";
import { readJson, requestInstance } from "../utils/request-instance";

export class ExtensionPairingService implements ExtensionPairingServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  createCode({
    publicOrigin,
    extensionId,
    instanceId,
    nonce,
    session,
  }: Parameters<ExtensionPairingServiceInterface["createCode"]>[0]) {
    return requestInstance({
      fetch: this.deps.fetch,
      url: `${publicOrigin}/api/auth/extension-pairing/code`,
      init: {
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
      read: (response) =>
        Effect.gen(function* () {
          if (!response.ok) {
            return yield* Effect.fail(
              new Error(
                `The server rejected pairing (HTTP ${response.status})`,
              ),
            );
          }
          const body = yield* readJson(response);
          return yield* Effect.try({
            try: () => memexCreatePairingCodeResponseSchema.parse(body),
            catch: (error) => error,
          });
        }),
    });
  }
}
