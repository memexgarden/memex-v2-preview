import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SaveContentByUrlInput,
  SaveContentByUrlOutput,
  SaveContentUrlInput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type { SaveContentUrlOutput } from "@app/common/features/page-interactions/cloud-functions/types";

function mapSaveContentByUrlInput(
  payload: SaveContentByUrlInput,
): SaveContentUrlInput {
  const data: SaveContentUrlInput["data"] = {
    url: payload.url,
  };
  if (payload.title !== undefined) {
    data.title = payload.title;
  }
  if (payload.description !== undefined) {
    data.description = payload.description;
  }
  if (payload.html !== undefined) {
    data.html = payload.html;
  }

  const mapped: SaveContentUrlInput = { data };
  if (payload.tags !== undefined) {
    mapped.tags = payload.tags;
  }
  if (payload.includeHtml !== undefined) {
    mapped.includeHtml = payload.includeHtml;
  }

  return mapped;
}

export class SaveContentByUrlLogic extends Logic<
  Record<string, never>,
  Record<string, never>
> {
  constructor() {
    super({ deps: {}, initialState: {} });
  }

  async execute(params: {
    input: SaveContentByUrlInput;
    saveContent: (input: SaveContentUrlInput) => Promise<SaveContentUrlOutput>;
  }): Promise<SaveContentByUrlOutput> {
    const result = await params.saveContent(
      mapSaveContentByUrlInput(params.input),
    );

    return {
      entity: result.entity,
      tags: result.tags,
      isNew: result.isNew,
      ...(result.jobId ? { jobId: result.jobId } : {}),
    };
  }
}
