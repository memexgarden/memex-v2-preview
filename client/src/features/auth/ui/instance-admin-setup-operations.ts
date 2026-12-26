import type { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { runCacheRead } from "@/features/core/utils/cache-read";
import type { AuthPageProps } from "@/features/auth/ui";

/** Creates the first admin account of a self-hosted instance from the sign-in page. */
export function createInstanceAdminSetup({
  service,
  publicOrigin,
  getSignal,
  reportError,
}: {
  service: {
    setupState(
      publicOrigin: string,
    ): Effect.Effect<{ needsAdmin: boolean }, unknown>;
    createSetupAdmin(params: {
      publicOrigin: string;
      email: string;
      password: string;
    }): Effect.Effect<void, unknown>;
  };
  publicOrigin: string;
  getSignal: () => AbortSignal;
  reportError: (error: unknown, context: string) => void;
}): NonNullable<AuthPageProps["instanceAdminSetup"]> {
  return {
    needsAdmin: async () => {
      try {
        const { needsAdmin } = await runCacheRead(
          service.setupState(publicOrigin),
          getSignal(),
        );
        return needsAdmin;
      } catch (error) {
        if (!getSignal().aborted)
          reportError(error, "Load instance setup state");
        throw error;
      }
    },
    createAdmin: async (email, password) => {
      try {
        await runBoundaryEffect(
          service.createSetupAdmin({ publicOrigin, email, password }),
        );
      } catch (error) {
        reportError(error, "Create instance admin account");
        throw error;
      }
    },
  };
}
