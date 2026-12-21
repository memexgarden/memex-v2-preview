import { Logic } from '@app/common/features/core/logic/logic'
import type { UserXApiAccess } from '../../twitter/types'
import type { XSyncApiServiceInterface } from '../services'
import type { XSyncStorage } from '../storage'

interface XSyncWebhookLogicDeps {
    services: { xSync: XSyncApiServiceInterface }
    storage: { xSync: XSyncStorage }
    resolveXApiAccess(userId: string): Promise<UserXApiAccess>
}

export class XSyncWebhookLogic extends Logic<
    XSyncWebhookLogicDeps,
    Record<string, never>
> {
    constructor(deps: XSyncWebhookLogicDeps) {
        super({ deps, initialState: {} })
    }

    async getConsumerSecret(webhookKey: string): Promise<string | undefined> {
        // Webhooks on a user's own app are checked with that app's secret.
        const connection =
            await this.deps.storage.xSync.getConnectionByWebhookKey(webhookKey)
        // Keys that are gone or unusable leave the webhook unanswered.
        const access = connection
            ? await this.deps
                  .resolveXApiAccess(connection.userId)
                  .catch(() => null)
            : null
        return access?.source === 'own_keys'
            ? access.keys.oauth1?.apiKeySecret
            : undefined
    }

    getCrcResponseToken(crcToken: string, consumerSecret?: string): string {
        return this.deps.services.xSync.getWebhookCrcResponseToken(
            crcToken,
            consumerSecret,
        )
    }

    verifySignature(
        params: Parameters<
            XSyncApiServiceInterface['verifyWebhookSignature']
        >[0],
    ): boolean {
        return this.deps.services.xSync.verifyWebhookSignature(params)
    }
}
