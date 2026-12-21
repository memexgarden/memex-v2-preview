import type {
  GetSharedResourceInput,
  GetSharedResourceOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const getSharedResourceOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function getSharedResource(
  input: GetSharedResourceInput,
  deps: FunctionHandlerDeps,
): Promise<GetSharedResourceOutput> {
  return new SharingLogic(deps).getSharedResource(input);
}
