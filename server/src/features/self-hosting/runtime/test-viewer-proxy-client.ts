import {
  request as sendRequest,
  type IncomingHttpHeaders,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";

export interface ProxyRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

export const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    ),
  );
export const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

/** `fetch` cannot send the Sec-Fetch headers and Origin that the proxy reads. */
export function requestProxy({
  server,
  targetUrl,
  method = "GET",
  headers,
  query,
}: ProxyRequestOptions & { server: Server; targetUrl: string }): Promise<{
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}> {
  const search = new URLSearchParams({ url: targetUrl, ...query });
  return new Promise((resolve, reject) => {
    const request = sendRequest(
      {
        hostname: "127.0.0.1",
        port: (server.address() as AddressInfo).port,
        path: `/api/proxy?${search}`,
        method,
        headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.once("error", reject);
        response.once("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    request.once("error", reject);
    request.end();
  });
}
