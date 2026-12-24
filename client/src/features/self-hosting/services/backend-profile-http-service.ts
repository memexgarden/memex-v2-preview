import {
  MEMEX_PROTOCOL_VERSION,
  createMemexClientRequestHeaders,
  memexCompatibilityErrorEnvelopeSchema,
  memexCompatibilityResponseSchema,
} from "@app/common/features/self-hosting/utils/contracts";
import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
import { memexExchangePairingCodeResponseSchema } from "@app/common/features/self-hosting/utils/pairing";
import { attempt } from "../utils/attempt";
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
    return attempt(async (signal) => {
      const response = await fetch(
        resolveMemexApiUrl(publicOrigin, "compatibility"),
        {
          cache: "no-store",
          signal,
          headers: createMemexClientRequestHeaders({
            clientType: "extension",
            clientVersion: extensionVersion,
            protocolMin: MEMEX_PROTOCOL_VERSION,
            protocolMax: MEMEX_PROTOCOL_VERSION,
            instanceId,
          }),
        },
      );
      const raw = await response.json();
      return response.status === 426
        ? memexCompatibilityErrorEnvelopeSchema.parse(raw)
        : memexCompatibilityResponseSchema.parse(raw);
    });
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
    return attempt(async (signal) => {
      const exchange = await fetch(
        `${publicOrigin}/api/auth/extension-pairing/exchange`,
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instanceId, nonce, code }),
        },
      );
      if (!exchange.ok) {
        throw new Error(`Pairing exchange failed with HTTP ${exchange.status}`);
      }
      return memexExchangePairingCodeResponseSchema.parse(
        await exchange.json(),
      );
    });
  }
}
