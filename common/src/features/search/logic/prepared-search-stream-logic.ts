import type { SearchStreamEvent } from "../../cloud-functions/services/types";
import {
  streamPreparedSearchEvents,
  type PreparedSearchStreamDeps,
} from "../utils/stream-prepared-search-events";
import type { PreparedSearchRequest } from "../utils/stream-search";

export class PreparedSearchStreamLogic {
  constructor(private readonly deps: PreparedSearchStreamDeps) {}

  streamPreparedSearchEvents(
    prepared: PreparedSearchRequest,
  ): AsyncIterableIterator<SearchStreamEvent> {
    return streamPreparedSearchEvents(this.deps, prepared);
  }
}
