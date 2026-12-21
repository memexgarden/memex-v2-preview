import type { StoredShellTheme } from "~/features/global-ui-state/storage";
import type { Background } from "~/background/types";
import type { Services } from "~/services/types";
import type { NativeHostInstance } from "@app/common/features/self-hosting/types";
import type { MobileInstanceBackgroundRemoteInterface } from "~/features/welcome/logic/mobile-instance-background-logic";

export interface AppDependencies {
  background: Background;
  services: Services;
  preloadedTheme?: StoredShellTheme;
}

export interface MobileInstanceBootFailure {
  status: "failed";
  errorMessage: string;
  /** `selectedOrigin` is the self-hosted origin the person chose, or null when the default deployment failed. */
  instance: NativeHostInstance;
  preloadedTheme?: StoredShellTheme;
  /** Set up for the default deployment, so reporting does not depend on the failed instance. */
  services: Services;
  mobileInstance: MobileInstanceBackgroundRemoteInterface;
}

export type MobileInstanceBoot =
  | { status: "ready"; dependencies: AppDependencies }
  | MobileInstanceBootFailure;
