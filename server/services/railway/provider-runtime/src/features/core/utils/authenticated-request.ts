import type { IncomingMessage, ServerResponse } from "node:http";
import type { RuntimeRequestAuth } from "./request-auth";

/** One HTTP request whose caller is known. */
export interface AuthenticatedRequest {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  auth: RuntimeRequestAuth;
}
