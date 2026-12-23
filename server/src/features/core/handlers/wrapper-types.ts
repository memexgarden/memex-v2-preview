import type { WrapperDeps, EdgeHandler } from "@shared/wrapper.ts";

export type { WrapperDeps, EdgeHandler };

export type BackendContext = Omit<
  WrapperDeps,
  "request" | "userId" | "getApiUrl"
>;
