import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { UserXApiAccess } from "../../twitter/types";
import { attempt } from "../../core/utils/attempt";
import type { XSyncApiServiceInterface } from "../types";
import type { XSyncStorageInterface } from "../storage/types";

interface XSyncWebhookLogicDeps {
  services: { xSync: XSyncApiServiceInterface };
  storage: { xSync: XSyncStorageInterface };
  resolveXApiAccess(userId: string): Promise<UserXApiAccess>;
}

export class XSyncWebhookLogic extends Logic<
  XSyncWebhookLogicDeps,
  Record<string, never>
> {
  constructor(deps: XSyncWebhookLogicDeps) {
    super({ deps, initialState: {} });
  }

  getConsumerSecret(
    webhookKey: string,
  ): Effect.Effect<string | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      // Webhooks on a user's own app are checked with that app's secret.
      const connection =
        yield* this.deps.storage.xSync.getConnectionByWebhookKey(webhookKey);
      if (!connection) return undefined;
      // Keys that are gone or unusable leave the webhook unanswered.
      const access = yield* attempt(() =>
        this.deps.resolveXApiAccess(connection.userId),
      ).pipe(Effect.catch(() => Effect.succeed(null)));
      return access?.source === "own_keys"
        ? access.keys.oauth1?.apiKeySecret
        : undefined;
    });
  }

  getCrcResponseToken(crcToken: string, consumerSecret?: string): string {
    return this.deps.services.xSync.getWebhookCrcResponseToken(
      crcToken,
      consumerSecret,
    );
  }

  verifySignature(
    params: Parameters<XSyncApiServiceInterface["verifyWebhookSignature"]>[0],
  ): boolean {
    return this.deps.services.xSync.verifyWebhookSignature(params);
  }
}
