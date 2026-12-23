import type { AuthPageProps } from "@/features/auth/ui";

/** Creates the first admin account of a self-hosted instance from the sign-in page. */
export function createInstanceAdminSetup({
  service,
  publicOrigin,
  getSignal,
  reportError,
}: {
  service: {
    setupState(params: {
      publicOrigin: string;
      signal: AbortSignal;
    }): Promise<{ needsAdmin: boolean }>;
    createSetupAdmin(params: {
      publicOrigin: string;
      email: string;
      password: string;
    }): Promise<void>;
  };
  publicOrigin: string;
  getSignal: () => AbortSignal;
  reportError: (error: unknown, context: string) => void;
}): NonNullable<AuthPageProps["instanceAdminSetup"]> {
  return {
    needsAdmin: async () => {
      try {
        return (
          await service.setupState({
            publicOrigin,
            signal: getSignal(),
          })
        ).needsAdmin;
      } catch (error) {
        if (!getSignal().aborted)
          reportError(error, "Load instance setup state");
        throw error;
      }
    },
    createAdmin: async (email, password) => {
      try {
        await service.createSetupAdmin({
          publicOrigin,
          email,
          password,
        });
      } catch (error) {
        reportError(error, "Create instance admin account");
        throw error;
      }
    },
  };
}
