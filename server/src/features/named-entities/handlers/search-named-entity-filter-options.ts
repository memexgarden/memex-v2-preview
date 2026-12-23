import type {
  NamedEntityFilterCursor,
  NamedEntityFilterOptionsPage,
} from "@app/common/features/named-entities/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export interface SearchNamedEntityFilterOptionsPayload {
  query?: string;
  limit?: number;
  cursor?: NamedEntityFilterCursor;
}

export async function searchNamedEntityFilterOptions(
  payload: SearchNamedEntityFilterOptionsPayload,
  deps: FunctionHandlerDeps,
): Promise<NamedEntityFilterOptionsPage> {
  const { userId } = deps;
  if (!userId) {
    throw new Error("Authentication required");
  }

  const filterOptions =
    await deps.namedEntityFilterOptionsWorkflow.createLogic(deps);
  return filterOptions.execute({
    userId,
    query: typeof payload?.query === "string" ? payload.query : undefined,
    limit: typeof payload?.limit === "number" ? payload.limit : undefined,
    cursor:
      payload?.cursor &&
      typeof payload.cursor.associationCount === "number" &&
      typeof payload.cursor.namedEntityId === "string"
        ? payload.cursor
        : undefined,
  });
}

export const searchNamedEntityFilterOptionsOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
};
