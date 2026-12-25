import { Effect } from "effect";

/**
 * Takes over the requests of a server that has its listeners but no connection
 * yet. Returns the Effect that closes the server.
 *
 * server.close() alone lets a busy connection send its next request to this
 * process. Here a connection without an accepted request ends at once, also a
 * WebSocket. Each other one ends with the last answer that it still waits for,
 * because a client can send several requests before it reads an answer.
 */
export function createServerClose(server) {
  const connections = new Map();
  let stopping = false;

  server.on("connection", (socket) => {
    if (stopping) {
      socket.destroy();
      return;
    }
    connections.set(socket, new Set());
    socket.once("close", () => connections.delete(socket));
  });

  const acceptUntilStop = (event, onAccept) => {
    const listeners = server.listeners(event);
    if (listeners.length === 0) return;
    server.removeAllListeners(event);
    server.on(event, (request, ...rest) => {
      if (stopping) return;
      onAccept?.(request, ...rest);
      for (const listener of listeners) {
        Reflect.apply(listener, server, [request, ...rest]);
      }
    });
  };
  acceptUntilStop("upgrade");
  acceptUntilStop("request", ({ socket }, response) => {
    const unanswered = connections.get(socket);
    if (!unanswered) return;
    unanswered.add(response);
    const settle = () => unanswered.delete(response);
    response.once("finish", settle);
    response.once("close", settle);
  });

  return Effect.callback((resume) => {
    stopping = true;
    server.close(() => resume(Effect.void));
    for (const [socket, unanswered] of connections) {
      // Node sends the answers of a connection in the order of its requests.
      const last = [...unanswered].at(-1);
      if (!last) {
        socket.destroy();
        continue;
      }
      last.shouldKeepAlive = false;
      // For an answer whose headers already promise to keep the connection.
      last.once("finish", () => socket.destroySoon());
    }
  });
}
