import { z } from 'zod'
import { memexVersionSchema } from './version'

export const MEMEX_RELEASE_MANIFEST_SCHEMA_VERSION = 1

export const memexReleaseArtifactSchema = z.object({
    platform: z.enum([
        'linux-amd64',
        'linux-arm64',
        'darwin-arm64',
        'macos-universal',
    ]),
    url: z.string().url(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    size: z.number().int().positive(),
})

export const memexReleaseLauncherSchema = z.object({
    manifestVersion: z.number().int().positive(),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
    programs: z.array(z.string().min(1)),
})

export const memexReleaseRecordSchema = z.object({
    version: memexVersionSchema,
    runtime: z.literal('native').optional(),
    publishedAt: z.string().datetime(),
    protocolVersion: z.number().int().positive(),
    schemaVersion: z.number().int().nonnegative(),
    minExtensionVersion: memexVersionSchema,
    maxExtensionVersion: memexVersionSchema.nullable(),
    recommendedExtensionVersion: memexVersionSchema,
    launcher: memexReleaseLauncherSchema.optional(),
    artifacts: z.array(memexReleaseArtifactSchema),
    releaseNotesUrl: z.string().url(),
    requiresBackup: z.boolean(),
})

export type MemexReleaseRecord = z.infer<typeof memexReleaseRecordSchema>

export const memexReleaseManifestPayloadSchema = z.object({
    schemaVersion: z.literal(MEMEX_RELEASE_MANIFEST_SCHEMA_VERSION),
    channel: z.enum(['stable', 'beta']),
    generatedAt: z.string().datetime(),
    releases: z.array(memexReleaseRecordSchema).min(1),
})

export type MemexReleaseManifestPayload = z.infer<
    typeof memexReleaseManifestPayloadSchema
>

export const memexSignedDocumentSchema = z.object({
    algorithm: z.literal('Ed25519'),
    keyId: z.string().min(1),
    payload: z.string().min(1),
    signature: z.string().min(1),
})

export type MemexSignedDocument = z.infer<typeof memexSignedDocumentSchema>

export const memexUpdateStateSchema = z.object({
    installedVersion: memexVersionSchema,
    latestVersion: memexVersionSchema.nullable(),
    updateAvailable: z.boolean(),
    lastCheckedAt: z.string().datetime().nullable(),
    error: z.string().nullable(),
})

export type MemexUpdateState = z.infer<typeof memexUpdateStateSchema>

export const memexUpdatePreferencesSchema = z.object({
    autoUpdates: z.boolean(),
})

export type MemexUpdatePreferences = z.infer<
    typeof memexUpdatePreferencesSchema
>

export const memexUpdateChoiceSchema = memexUpdatePreferencesSchema.extend({
    dismissedVersion: memexVersionSchema.nullable().optional(),
})

export type MemexUpdateChoice = z.infer<typeof memexUpdateChoiceSchema>
