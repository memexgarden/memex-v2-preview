import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";

export async function createImageSupportBackground(deps: BackgroundModuleDeps) {
  const [{ ImageSupportBackgroundLogic }, { ImageHttpService }] =
    await Promise.all([
      import("@/features/images/logic/image-support-background-logic"),
      import("@/features/images/services/image-http-service"),
    ]);
  const imageHttp = new ImageHttpService({
    fetch: globalThis.fetch.bind(globalThis),
    runtimeConfig: deps.services.runtimeConfig,
    getSession: async () => {
      const user = await deps.services.auth.getCurrentUser();
      if (!user) {
        return null;
      }
      const { accessToken } = await deps.services.auth.refreshIdToken();
      return { userId: user.uid, accessToken };
    },
  });

  return new ImageSupportBackgroundLogic({
    ...deps,
    services: { ...deps.services, imageHttp },
  });
}
