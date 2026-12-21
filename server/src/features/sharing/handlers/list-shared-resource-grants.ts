import type {
  ListSharedResourceGrantsInput,
  ListSharedResourceGrantsOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const listSharedResourceGrantsOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function listSharedResourceGrants(
  input: ListSharedResourceGrantsInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedResourceGrantsOutput> {
  return new SharingLogic(deps).listSharedResourceGrants(input);
}
