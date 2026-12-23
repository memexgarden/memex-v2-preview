import { Logic } from "@app/common/features/core/logic/logic";
import type { GetContentEntitiesDeps } from "../utils/get-content-entities";
import { getContentEntities } from "../utils/get-content-entities";
import type { GetContentEntitiesInput } from "@app/common/features/page-interactions/handlers/types";

export class GetContentEntitiesLogic extends Logic<
  GetContentEntitiesDeps,
  Record<string, never>
> {
  constructor(deps: GetContentEntitiesDeps) {
    super({ deps, initialState: {} });
  }

  execute({
    input,
    userId,
    signal,
  }: {
    input: GetContentEntitiesInput;
    userId: string | null;
    signal?: AbortSignal;
  }) {
    return getContentEntities(input, { ...this.deps, userId, signal });
  }
}
