import { Effect } from 'effect'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { SETTINGS_CONFIG, type UserDoc } from '@app/common/features/users/types'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type { UsersAccountLogic } from '../types'

export function ensureMcpApiKeyEffect(
    userId: string,
    users: Pick<UsersAccountLogic, 'getUser' | 'updateUser'>,
): Effect.Effect<string, unknown> {
    return Effect.gen(function* () {
        const user = yield* Effect.tryPromise({
            try: () => users.getUser(userId),
            catch: (error) => error,
        })
        const baseSettings = user?.settings ?? SETTINGS_CONFIG
        const baseMcpServer =
            user?.settings?.mcpServer ?? SETTINGS_CONFIG.mcpServer
        const existingApiKey = baseMcpServer.config.apiKey
        if (existingApiKey) {
            return existingApiKey
        }

        const apiKey = generateUUID()

        const nextSettings: UserDoc['settings'] = {
            ...baseSettings,
            mcpServer: {
                ...baseMcpServer,
                config: {
                    ...baseMcpServer.config,
                    apiKey,
                },
            },
        }

        yield* Effect.tryPromise({
            try: () => users.updateUser(userId, { settings: nextSettings }),
            catch: (error) => error,
        })
        return apiKey
    })
}

export function ensureMcpApiKey(
    userId: string,
    users: Pick<UsersAccountLogic, 'getUser' | 'updateUser'>,
): Promise<string> {
    return runBoundaryEffect(ensureMcpApiKeyEffect(userId, users))
}
