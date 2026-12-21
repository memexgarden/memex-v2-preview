import { z } from 'zod'

import {
    MEMEX_EXTENSION_PAIRING_MESSAGE,
    MEMEX_EXTENSION_PROFILE_MESSAGE,
} from './pairing-protocol'

export * from './pairing-protocol'

export const memexPendingPairingSchema = z.object({
    profileId: z.string().uuid(),
    instanceId: z.string().uuid(),
    origin: z.string().url(),
    nonce: z.string().min(32).max(256),
    createdAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().positive(),
})

export type MemexPendingPairing = z.infer<typeof memexPendingPairingSchema>

export const memexExtensionPairingMessageSchema = z.object({
    type: z.literal(MEMEX_EXTENSION_PAIRING_MESSAGE),
    instanceId: z.string().uuid(),
    nonce: z.string().min(32).max(256),
    code: z.string().min(32).max(512),
})

export type MemexExtensionPairingMessage = z.infer<
    typeof memexExtensionPairingMessageSchema
>

export const memexCreatePairingCodeRequestSchema = z.object({
    extensionId: z.string().regex(/^[a-p]{32}$/),
    instanceId: z.string().uuid(),
    nonce: z.string().min(32).max(256),
    session: z.object({
        accessToken: z.string().min(20),
        refreshToken: z.string().min(1).max(4096),
        expiresAt: z.number().int().positive().nullable(),
    }),
})

export const memexCreatePairingCodeResponseSchema = z.object({
    code: z.string().min(32),
    expiresAt: z.number().int().positive(),
})

export const memexExchangePairingCodeRequestSchema = z.object({
    instanceId: z.string().uuid(),
    nonce: z.string().min(32).max(256),
    code: z.string().min(32).max(512),
})

export const memexExchangePairingCodeResponseSchema = z.object({
    accessToken: z.string().min(20),
    refreshToken: z.string().min(1).max(4096),
    expiresAt: z.number().int().positive().nullable(),
})
