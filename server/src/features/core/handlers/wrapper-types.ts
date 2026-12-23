import type { WrapperDeps } from "@shared/wrapper.ts";

export type BackendContext = Omit<
  WrapperDeps,
  "request" | "userId" | "getApiUrl"
>;
