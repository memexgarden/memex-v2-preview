import { Logic } from "@app/common/features/core/logic/logic";
import type { SearchStreamEvent } from "../../cloud-functions/services/types";
import {
  streamPreparedSearchEvents,
  type PreparedSearchStreamDeps,
} from "../utils/stream-prepared-search-events";
import type { PreparedSearchRequest } from "../utils/stream-search";

export class PreparedSearchStreamLogic extends Logic<
  PreparedSearchStreamDeps,
  Record<string, never>
> {
  constructor(deps: PreparedSearchStreamDeps) {
    super({ deps, initialState: {} });
  }

  streamPreparedSearchEvents(
    prepared: PreparedSearchRequest,
  ): AsyncIterableIterator<SearchStreamEvent> {
    return streamPreparedSearchEvents(this.deps, prepared);
  }
}
