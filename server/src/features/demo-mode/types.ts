export type LandingDemoOperations = {
  resolveLandingDemoOwnerUserId: (
    rawSlug: string | null | undefined,
    options?: {
      apiUrl?: string;
    },
  ) => string | null;
};
