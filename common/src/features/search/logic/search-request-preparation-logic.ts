import { Logic } from "@app/common/features/core/logic/logic";
import type { SearchContentInput } from "../../cloud-functions/services/types";
import {
  prepareSearchRequestBase,
  type SearchRequestPreparationDeps,
} from "../utils/prepare-search-request";
import type { PreparedSearchRequestBase } from "../utils/stream-search";

export class SearchRequestPreparationLogic extends Logic<
  SearchRequestPreparationDeps,
  Record<string, never>
> {
  constructor(deps: SearchRequestPreparationDeps) {
    super({ deps, initialState: {} });
  }

  prepareSearchRequestBase(
    input: SearchContentInput,
  ): Promise<PreparedSearchRequestBase> {
    return prepareSearchRequestBase(this.deps, input);
  }
}
