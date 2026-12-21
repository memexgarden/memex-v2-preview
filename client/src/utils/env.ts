import type { RuntimeConfig } from '@app/common/services/runtime-config'

export const isEmulator = (runtimeConfig: RuntimeConfig): boolean =>
    runtimeConfig.isEmulator

export const isProduction = (runtimeConfig: RuntimeConfig): boolean =>
    runtimeConfig.isProduction
