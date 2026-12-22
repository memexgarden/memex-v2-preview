import { ServerResponse, type IncomingMessage, type Server } from "node:http";
import { PassThrough, Readable } from "node:stream";

/**
 * Gives a request of a signed-in user to the server's request listener without
 * a network connection, and collects what the response writes.
 */
export function sendRequest(
  server: Server,
  method: string,
  url: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
) {
  const request = Object.assign(
    Readable.from(
      options.body === undefined
        ? []
        : [Buffer.from(JSON.stringify(options.body))],
    ),
    {
      method,
      url,
      headers: {
        host: "runtime.test",
        authorization: "Bearer user-token",
        ...options.headers,
      },
    },
  ) as unknown as IncomingMessage;
  const response = new ServerResponse(request);
  const chunks: string[] = [];
  for (const name of ["write", "end"] as const) {
    const original = response[name].bind(response) as (
      chunk?: unknown,
    ) => boolean & ServerResponse;
    response[name] = (chunk?: unknown) => {
      if (chunk) chunks.push(String(chunk));
      return original(chunk);
    };
  }
  const socket = new PassThrough();
  socket.resume();
  response.assignSocket(socket as never);
  const finished = new Promise<void>((resolve) => {
    response.once("finish", resolve);
  });
  server.emit("request", request, response);
  return { response, chunks, finished };
}
