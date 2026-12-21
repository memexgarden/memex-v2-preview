import type {
  UpdateSharedSearchLinkMetadataInput,
  UpdateSharedSearchLinkMetadataOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const updateSharedSearchLinkMetadataOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function updateSharedSearchLinkMetadata(
  input: UpdateSharedSearchLinkMetadataInput,
  deps: FunctionHandlerDeps,
): Promise<UpdateSharedSearchLinkMetadataOutput> {
  return new SharingLogic(deps).updateSharedSearchLinkMetadata(input);
}
