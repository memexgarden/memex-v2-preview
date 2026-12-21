import type {
  DeleteSharedSearchLinkInput,
  DeleteSharedSearchLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const deleteSharedSearchLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteSharedSearchLink(
  input: DeleteSharedSearchLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedSearchLinkOutput> {
  return new SharingLogic(deps).deleteSharedSearchLink(input);
}
