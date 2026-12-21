import type {
  ListSharedSearchLinksInput,
  ListSharedSearchLinksOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const listSharedSearchLinksOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function listSharedSearchLinks(
  input: ListSharedSearchLinksInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedSearchLinksOutput> {
  return new SharingLogic(deps).listSharedSearchLinks(input);
}
