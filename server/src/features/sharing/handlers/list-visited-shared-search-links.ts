import type {
  ListVisitedSharedSearchLinksInput,
  ListVisitedSharedSearchLinksOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const listVisitedSharedSearchLinksOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function listVisitedSharedSearchLinks(
  input: ListVisitedSharedSearchLinksInput,
  deps: FunctionHandlerDeps,
): Promise<ListVisitedSharedSearchLinksOutput> {
  return new SharingLogic(deps).listVisitedSharedSearchLinks(input);
}
