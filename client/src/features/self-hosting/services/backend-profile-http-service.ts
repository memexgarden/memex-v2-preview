import { Effect } from "effect";
import {
  MEMEX_PROTOCOL_VERSION,
  createMemexClientRequestHeaders,
  memexCompatibilityErrorEnvelopeSchema,
  memexCompatibilityResponseSchema,
} from "@app/common/features/self-hosting/utils/contracts";
import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
import { memexExchangePairingCodeResponseSchema } from "@app/common/features/self-hosting/utils/pairing";
import { attempt } from "../utils/attempt";
import { createServerError } from "../utils/server-error";
import type { BackendProfileHttpServiceInterface } from "./types";

export class BackendProfileHttpService implements BackendProfileHttpServiceInterface {
  getCompatibility({
    publicOrigin,
    extensionVersion,
    instanceId,
  }: {
    publicOrigin: string;
    extensionVersion: string;
    instanceId: string;
  }) {
    return Effect.gen(function* () {
      // The own signal of an attempt ends with the headers, before the body.
      const signal = yield* Effect.abortSignal;
      const response = yield* attempt(() =>
        fetch(resolveMemexApiUrl(publicOrigin, "compatibility"), {
          cache: "no-store",
          signal,
          headers: createMemexClientRequestHeaders({
            clientType: "extension",
            clientVersion: extensionVersion,
            protocolMin: MEMEX_PROTOCOL_VERSION,
            protocolMax: MEMEX_PROTOCOL_VERSION,
            instanceId,
          }),
        }),
      );
      const raw = yield* attempt((): Promise<unknown> => response.json());
      return yield* Effect.try({
        try: () =>
          response.status === 426
            ? memexCompatibilityErrorEnvelopeSchema.parse(raw)
            : memexCompatibilityResponseSchema.parse(raw),
        catch: (error) => error,
      });
    }).pipe(Effect.scoped);
  }

  exchangePairingCode({
    publicOrigin,
    instanceId,
    nonce,
    code,
  }: {
    publicOrigin: string;
    instanceId: string;
    nonce: string;
    code: string;
  }) {
    return Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* attempt(() =>
        fetch(`${publicOrigin}/api/auth/extension-pairing/exchange`, {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instanceId, nonce, code }),
        }),
      );
      if (!response.ok) {
        return yield* Effect.fail(
          createServerError(
            "The Memex server did not accept the sign-in. Try again.",
            { code: "PAIRING_EXCHANGE_REFUSED", status: response.status },
          ),
        );
      }
      const raw = yield* attempt((): Promise<unknown> => response.json());
      return yield* Effect.try({
        try: () => memexExchangePairingCodeResponseSchema.parse(raw),
        catch: (cause) =>
          new Error(
            "The Memex server sent an invalid answer to the sign-in. Try again.",
            { cause },
          ),
      });
    }).pipe(Effect.scoped);
  }
}
