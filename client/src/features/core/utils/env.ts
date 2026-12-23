import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";

export const isEmulator = (runtimeConfig: RuntimeConfig): boolean =>
  runtimeConfig.isEmulator;

export const isProduction = (runtimeConfig: RuntimeConfig): boolean =>
  runtimeConfig.isProduction;
