import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A password page or a proxy before a server: it refuses every request. */
export class RefusingServer {
  readonly #server: Server;
  /** The HTTP status of each answer. */
  status = 401;

  private constructor() {
    this.#server = createServer((_request, response) => {
      response.writeHead(this.status, {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": "text/plain",
      });
      response.end("Refused");
    });
  }

  static async start(): Promise<RefusingServer> {
    const refusing = new RefusingServer();
    refusing.#server.listen(0, "localhost");
    await once(refusing.#server, "listening");
    return refusing;
  }

  /** Host and port, as the extension names the server in a message. */
  get host(): string {
    return `localhost:${(this.#server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }
}
