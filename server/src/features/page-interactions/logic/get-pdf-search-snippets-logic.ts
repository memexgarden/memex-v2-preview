import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  GetPdfSearchSnippetsInput,
  GetPdfSearchSnippetsOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

type GetPdfSearchSnippetsLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
};

export class GetPdfSearchSnippetsLogic extends Logic<
  GetPdfSearchSnippetsLogicDeps,
  Record<string, never>
> {
  constructor(deps: GetPdfSearchSnippetsLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute({
    input,
    userId,
  }: {
    input: GetPdfSearchSnippetsInput;
    userId: string | null;
  }): Effect.Effect<GetPdfSearchSnippetsOutput, unknown> {
    if (!userId) {
      return Effect.fail(new Error("User ID is required"));
    }

    return readEffect(() =>
      this.deps.storage.pageInteractions.getPdfSearchSnippets(input, {
        user_id: userId,
      }),
    ).pipe(Effect.map((snippetsByContentId) => ({ snippetsByContentId })));
  }
}
