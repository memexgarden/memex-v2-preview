import type { MemexVersion } from "./version";

/**
 * The oldest self-hosted server version that this client build works with.
 * Raise it in the release that ships a client change which needs a newer
 * server. An older server cannot know about newer clients, so the client
 * reports `server_update_required` itself when the server is below it.
 */
export const MEMEX_MIN_SERVER_VERSION: MemexVersion = "0.0.0";
