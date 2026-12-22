import { Logic } from "@app/common/features/core/logic/logic";
import type {
  GetPdfSearchSnippetsInput,
  GetPdfSearchSnippetsOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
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

  async execute({
    input,
    userId,
  }: {
    input: GetPdfSearchSnippetsInput;
    userId: string | null;
  }): Promise<GetPdfSearchSnippetsOutput> {
    if (!userId) {
      throw new Error("User ID is required");
    }

    return {
      snippetsByContentId:
        await this.deps.storage.pageInteractions.getPdfSearchSnippets(input, {
          user_id: userId,
        }),
    };
  }
}
