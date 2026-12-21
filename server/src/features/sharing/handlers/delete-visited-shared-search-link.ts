import type {
  DeleteVisitedSharedSearchLinkInput,
  DeleteVisitedSharedSearchLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const deleteVisitedSharedSearchLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteVisitedSharedSearchLink(
  input: DeleteVisitedSharedSearchLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteVisitedSharedSearchLinkOutput> {
  return new SharingLogic(deps).deleteVisitedSharedSearchLink(input);
}
