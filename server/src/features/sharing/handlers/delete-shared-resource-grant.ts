import type {
  DeleteSharedResourceGrantInput,
  DeleteSharedResourceGrantOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const deleteSharedResourceGrantOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteSharedResourceGrant(
  input: DeleteSharedResourceGrantInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedResourceGrantOutput> {
  return new SharingLogic(deps).deleteSharedResourceGrant(input);
}
