import type { ConnectionServiceInterface } from "./types.js";

export class BrowserConnectionService implements ConnectionServiceInterface {
  listenOnline(listener: () => void): () => void {
    window.addEventListener("online", listener);
    return () => window.removeEventListener("online", listener);
  }
}
