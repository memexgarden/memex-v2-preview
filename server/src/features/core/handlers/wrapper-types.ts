import type { BackendStorageModules } from "../storage/types";
import type { BackendServicesModules } from "../services/types";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import type {
  WrapperDeps,
  WrapperOptions,
  EdgeHandler,
} from "@shared/wrapper.ts";

export type { WrapperDeps, WrapperOptions, EdgeHandler };

export interface StreamingResponse {
  sendChunk: (chunk: unknown) => void;
}

export type BackendContext = Omit<
  WrapperDeps,
  "request" | "userId" | "getApiUrl"
>;

export type DatabaseTaskFunctionOptions = {
  runtimeOptions?: {
    memory?: string;
  };
};

export type DatabaseTaskFunction<Input extends { userId: string }> = (deps: {
  userId: string;
  db: BackendDatabaseClient;
  storage: BackendStorageModules;
  services: BackendServicesModules;
  getServerTimestamp: () => number;
}) => (input: Input) => Promise<void>;
