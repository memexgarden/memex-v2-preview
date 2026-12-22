import type { SearchContentInput } from "../../cloud-functions/services/types";
import {
  prepareSearchRequestBase,
  type SearchRequestPreparationDeps,
} from "../utils/prepare-search-request";
import type { PreparedSearchRequestBase } from "../utils/stream-search";

export class SearchRequestPreparationLogic {
  constructor(private readonly deps: SearchRequestPreparationDeps) {}

  prepareSearchRequestBase(
    input: SearchContentInput,
  ): Promise<PreparedSearchRequestBase> {
    return prepareSearchRequestBase(this.deps, input);
  }
}
