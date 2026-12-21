import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    memexUpdateChoiceSchema,
    memexReleaseManifestPayloadSchema,
    memexSignedDocumentSchema,
    memexUpdateStateSchema,
    type MemexUpdateChoice,
    type MemexReleaseRecord,
    type MemexUpdateState,
} from '@app/common/features/self-hosting/releases'
import { compareMemexVersions } from '@app/common/features/self-hosting/version'
import { access, mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { SelfHostedServerConfig } from './config'
import { UpdatePreferencesLogic } from './logic/update-preferences-logic'
import type { UpdatePreferencesStorage } from './storage/update-preferences-storage'
import {
    readConfiguredValue,
    verifySignedJsonDocument,
} from './signed-document'

export type ReleaseCheck = {
    state: MemexUpdateState
    release: MemexReleaseRecord | null
}

const AUTO_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000
const AUTO_UPDATE_INITIAL_DELAY_MS = 60 * 1000

export function createReleaseRuntime(params: {
    config: SelfHostedServerConfig
    updatePreferencesStorage: UpdatePreferencesStorage
    logger: LoggerServiceInterface
}) {
    let lastCheck: ReleaseCheck | null = null

    const unavailable = (error: string): ReleaseCheck => ({
        release: null,
        state: memexUpdateStateSchema.parse({
            installedVersion: params.config.discovery.serverVersion,
            latestVersion: null,
            updateAvailable: false,
            lastCheckedAt: new Date().toISOString(),
            error,
        }),
    })

    const check = async (): Promise<ReleaseCheck> => {
        if (!params.config.releaseManifestUrl) {
            lastCheck = unavailable('Release manifest URL is not configured')
            return lastCheck
        }
        const publicKey = await readConfiguredValue({
            inlineValue: params.config.releasePublicKey,
            filePath: params.config.releasePublicKeyFile,
        })
        if (!publicKey) {
            lastCheck = unavailable(
                'Release verification public key is not configured',
            )
            return lastCheck
        }

        try {
            const response = await fetch(params.config.releaseManifestUrl, {
                headers: { accept: 'application/json' },
                signal: AbortSignal.timeout(15_000),
            })
            if (!response.ok) {
                throw new Error(
                    `Release manifest request failed (${response.status})`,
                )
            }
            const document = memexSignedDocumentSchema.parse(
                await response.json(),
            )
            const manifest = memexReleaseManifestPayloadSchema.parse(
                verifySignedJsonDocument({
                    document,
                    publicKey,
                    expectedKeyId: params.config.releaseKeyId,
                }),
            )
            if (manifest.channel !== params.config.releaseChannel) {
                throw new Error(
                    `Release manifest channel ${manifest.channel} does not match ${params.config.releaseChannel}`,
                )
            }
            const release = [...manifest.releases]
                .sort((left, right) =>
                    compareMemexVersions(right.version, left.version),
                )
                .find(
                    (candidate) =>
                        compareMemexVersions(
                            candidate.version,
                            params.config.discovery.serverVersion,
                        ) > 0,
                )
            lastCheck = {
                release: release ?? null,
                state: memexUpdateStateSchema.parse({
                    installedVersion: params.config.discovery.serverVersion,
                    latestVersion: release?.version ?? null,
                    updateAvailable: release !== undefined,
                    lastCheckedAt: new Date().toISOString(),
                    error: null,
                }),
            }
            return lastCheck
        } catch (error) {
            lastCheck = unavailable(
                error instanceof Error
                    ? error.message
                    : 'Release manifest check failed',
            )
            return lastCheck
        }
    }

    const queueUpdate = async (result: ReleaseCheck): Promise<void> => {
        if (!result.release || !result.state.updateAvailable) {
            throw new Error(
                result.state.error ?? 'No server update is available',
            )
        }
        await mkdir(params.config.operationsDirectory, { recursive: true })
        const target = path.join(
            params.config.operationsDirectory,
            'update-request.json',
        )
        try {
            await access(target)
            return
        } catch (error) {
            if (
                !error ||
                typeof error !== 'object' ||
                !('code' in error) ||
                error.code !== 'ENOENT'
            ) {
                throw error
            }
        }
        const temporary = `${target}.tmp`
        await writeFile(
            temporary,
            `${JSON.stringify(
                {
                    requestedAt: new Date().toISOString(),
                    instanceId: params.config.discovery.instanceId,
                    release: result.release,
                },
                null,
                2,
            )}\n`,
            { mode: 0o600 },
        )
        await rename(temporary, target)
    }

    const getUpdatePreferences = async () =>
        UpdatePreferencesLogic.resolve(
            await params.updatePreferencesStorage.getPreferences(),
        )

    const checkForAdmin = async (adminId: string, refresh: boolean) => {
        const result = refresh ? await check() : await (lastCheck ?? check())
        const [preferences, dismissedVersion] = await Promise.all([
            getUpdatePreferences(),
            params.updatePreferencesStorage.getDismissedVersion(adminId),
        ])
        return {
            ...result,
            preferences,
            dismissed:
                result.release != null &&
                dismissedVersion === result.release.version,
        }
    }

    const runAutomaticUpdateCheck = async (): Promise<void> => {
        const preferences = await getUpdatePreferences()
        if (!preferences.autoUpdates) return
        const result = await check()
        if (result.state.updateAvailable) {
            await queueUpdate(result)
        }
    }

    return {
        check,
        runAutomaticUpdateCheck,
        async current(): Promise<ReleaseCheck> {
            return lastCheck ?? check()
        },
        async requestUpdate(): Promise<ReleaseCheck> {
            const result = await check()
            await queueUpdate(result)
            return result
        },
        checkForAdmin(adminId: string) {
            return checkForAdmin(adminId, true)
        },
        currentForAdmin(adminId: string) {
            return checkForAdmin(adminId, false)
        },
        async saveAdminChoice(adminId: string, input: unknown) {
            const choice: MemexUpdateChoice =
                memexUpdateChoiceSchema.parse(input)
            return params.updatePreferencesStorage.saveAdminChoice({
                adminId,
                choice,
            })
        },
        startAutomaticUpdates(): () => void {
            const run = () => {
                void runAutomaticUpdateCheck().catch((error) => {
                    params.logger.error('Automatic Memex update check failed', {
                        error,
                    })
                })
            }
            const initialTimer = setTimeout(run, AUTO_UPDATE_INITIAL_DELAY_MS)
            const intervalTimer = setInterval(
                run,
                AUTO_UPDATE_CHECK_INTERVAL_MS,
            )
            initialTimer.unref()
            intervalTimer.unref()
            return () => {
                clearTimeout(initialTimer)
                clearInterval(intervalTimer)
            }
        },
    }
}

export type ReleaseRuntime = ReturnType<typeof createReleaseRuntime>
