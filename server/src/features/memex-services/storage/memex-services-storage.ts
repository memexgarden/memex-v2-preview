import { Effect } from 'effect'
import {
    isMemexServicesCredentialKind,
    type MemexServicesCredentialKind,
} from '@app/common/features/memex-services/contracts'
import type { EncryptedProviderCredential } from '@app/common/features/provider-credentials/types'
import type { BackendDatabaseClient } from '../../../types/database'

export type EncryptedMemexServicesCredential = {
    kind: MemexServicesCredentialKind
    encrypted: EncryptedProviderCredential
}

/**
 * On memex.garden: the self-hosted instances that may spend the credits of an account.
 * On an instance: its encrypted credential for memex.garden. Each read asks the database, so a new connection works in every running service.
 */
export class MemexServicesStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    connect(params: {
        userId: string
        instanceId: string
        tokenDigest: string
    }): Effect.Effect<void, unknown> {
        return Effect.tryPromise({
            try: async () => {
                const { error } = await this.db.rpc(
                    'memex_connect_self_hosted_cloud',
                    {
                        p_user_id: params.userId,
                        p_instance_id: params.instanceId,
                        p_token_digest: params.tokenDigest,
                        p_now_ms: Date.now(),
                    },
                )
                if (error) throw error
            },
            catch: (error) => error,
        })
    }

    resolveUserId(tokenDigest: string): Effect.Effect<string | null, unknown> {
        return Effect.tryPromise({
            try: async () => {
                const { data, error } = await this.db.rpc(
                    'memex_resolve_self_hosted_cloud',
                    { p_token_digest: tokenDigest },
                )
                if (error) throw error
                return data[0]?.user_id ?? null
            },
            catch: (error) => error,
        })
    }

    disconnect(tokenDigest: string): Effect.Effect<void, unknown> {
        return Effect.tryPromise({
            try: async () => {
                const { error } = await this.db.rpc(
                    'memex_disconnect_self_hosted_cloud',
                    { p_token_digest: tokenDigest },
                )
                if (error) throw error
            },
            catch: (error) => error,
        })
    }

    readCredentialKind(): Effect.Effect<
        MemexServicesCredentialKind | null,
        unknown
    > {
        return Effect.tryPromise({
            try: async () => {
                const { data, error } = await this.db
                    .from('instance_memex_services')
                    .select('credential_kind')
                    .maybeSingle()
                if (error) throw error
                return data ? parseKind(data.credential_kind) : null
            },
            catch: (error) => error,
        })
    }

    readEncryptedCredential(): Effect.Effect<
        EncryptedMemexServicesCredential | null,
        unknown
    > {
        return Effect.tryPromise({
            try: async () => {
                const { data, error } = await this.db
                    .from('instance_memex_services')
                    .select('credential_kind, token_ciphertext, token_iv')
                    .maybeSingle()
                if (error) throw error
                return data
                    ? {
                          kind: parseKind(data.credential_kind),
                          encrypted: {
                              ciphertext: data.token_ciphertext,
                              iv: data.token_iv,
                          },
                      }
                    : null
            },
            catch: (error) => error,
        })
    }

    saveEncryptedCredential(
        params: EncryptedMemexServicesCredential,
    ): Effect.Effect<void, unknown> {
        return Effect.tryPromise({
            try: async () => {
                const { error } = await this.db
                    .from('instance_memex_services')
                    .upsert({
                        id: true,
                        credential_kind: params.kind,
                        token_ciphertext: params.encrypted.ciphertext,
                        token_iv: params.encrypted.iv,
                    })
                if (error) throw error
            },
            catch: (error) => error,
        })
    }

    removeCredential(): Effect.Effect<void, unknown> {
        return Effect.tryPromise({
            try: async () => {
                const { error } = await this.db
                    .from('instance_memex_services')
                    .delete()
                    .eq('id', true)
                if (error) throw error
            },
            catch: (error) => error,
        })
    }
}

function parseKind(value: string): MemexServicesCredentialKind {
    if (!isMemexServicesCredentialKind(value)) {
        throw new Error(`Unknown memex.garden credential kind "${value}"`)
    }
    return value
}
