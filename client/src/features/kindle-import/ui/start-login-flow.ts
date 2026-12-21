import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import {
    KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE,
    KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE,
} from '@/features/kindle-import/messages'
import type { KindleImportBridgeServiceInterface } from '../services/import-bridge'

export const KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY = 4
export { KINDLE_IMPORT_ONBOARDING_QUERY_PARAM } from '../types'
export {
    KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE,
    KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE,
}

type KindleImportFlowBgModules = Pick<
    BackgroundModuleRemoteInterfaces,
    'kindleImport' | 'errorHandling'
>

export async function startKindleImportLoginFlow(params: {
    bgModules: KindleImportFlowBgModules
    bridgeService: KindleImportBridgeServiceInterface
    marketplaceDomain?: string
    syncsPerDay?: number
}): Promise<void> {
    const syncsPerDay =
        params.syncsPerDay ?? KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY

    if (params.bridgeService.canUseDirectExtensionRuntime()) {
        await params.bgModules.kindleImport.startLoginFlow({
            marketplaceDomain: params.marketplaceDomain,
            syncsPerDay,
        })
        return
    }

    try {
        await params.bridgeService.sendStartLoginCommand({
            marketplaceDomain: params.marketplaceDomain,
            syncsPerDay,
        })
    } catch (error) {
        captureBridgeError(params.bgModules, error, 'kindle-import:start-login')
        throw error
    }
}

export async function forceKindleImportSync(params: {
    bgModules: KindleImportFlowBgModules
    bridgeService: KindleImportBridgeServiceInterface
    marketplaceDomain?: string
}): Promise<void> {
    if (params.bridgeService.canUseDirectExtensionRuntime()) {
        await params.bgModules.kindleImport.manualSync({
            marketplaceDomain: params.marketplaceDomain,
        })
        return
    }

    try {
        await params.bridgeService.sendForceSyncCommand({
            marketplaceDomain: params.marketplaceDomain,
        })
    } catch (error) {
        captureBridgeError(params.bgModules, error, 'kindle-import:force-sync')
        throw error
    }
}

function captureBridgeError(
    bgModules: KindleImportFlowBgModules,
    error: unknown,
    context: string,
): void {
    bgModules.errorHandling.events.emitDetached({
        type: 'captureError',
        error,
        options: { context, errorClass: 'yellow' },
    })
}
