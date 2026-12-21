import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "~/features/core/handlers/agent-runtime-service-auth";
import type {
  SaveContentByUrlInput,
  SaveContentByUrlOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import { saveContentEntityFunction } from "../logic/save-content-entity-logic";
import { withMemexGardenContent } from "../../content-api/handlers/with-memex-garden-content";

export { SaveContentByUrlLogic } from "../logic/save-content-by-url-logic";

export async function saveContentByUrl(
  input: SaveContentByUrlInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentByUrlOutput> {
  return withMemexGardenContent(deps, [input.url], () =>
    deps.pageInteractionsRuntimeWorkflow.saveContentByUrl({
      input,
      saveContent: (payload) => saveContentEntityFunction(payload, deps),
    }),
  );
}

export const saveContentByUrlOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};
