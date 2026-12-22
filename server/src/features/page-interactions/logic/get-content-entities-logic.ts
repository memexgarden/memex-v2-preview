import type { GetContentEntitiesDeps } from "../utils/get-content-entities";
import { getContentEntities } from "../utils/get-content-entities";
import type { GetContentEntitiesInput } from "@app/common/features/page-interactions/cloud-functions/types";

export class GetContentEntitiesLogic {
  constructor(private readonly deps: GetContentEntitiesDeps) {}

  execute({
    input,
    userId,
  }: {
    input: GetContentEntitiesInput;
    userId: string | null;
  }) {
    return getContentEntities(input, { ...this.deps, userId });
  }
}
