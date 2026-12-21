import type {
  ExecuteSharedSearchInput,
  ExecuteSharedSearchOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const executeSharedSearchOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function executeSharedSearch(
  input: ExecuteSharedSearchInput,
  deps: FunctionHandlerDeps,
): Promise<ExecuteSharedSearchOutput> {
  return new SharingLogic(deps).executeSharedSearch(input);
}
