import type { DBDocument } from "../../core/database/types";

export interface FaviconDoc extends DBDocument {
  data: Uint8Array;
  mimeType: string;
  favicon_url: string;
}
