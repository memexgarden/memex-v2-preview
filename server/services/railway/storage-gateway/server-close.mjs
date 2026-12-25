import * as Effect from "effect/Effect";

/**
 * Watches the connections of a server from its start. Returns the Effect that
 * closes it: a connection without an accepted request ends at once, also a
 * WebSocket, and each other one ends with its answer. server.close() alone
 * would let a busy connection send its next request to this process.
 */
export function createServerClose(server) {
  const sockets = new Set();
  const answers = new Map();
  let stopping = false;
  const endWithAnswer = (response, socket) => {
    response.shouldKeepAlive = false;
    // For an answer whose headers already promise to keep the connection.
    response.once("finish", () => socket.destroySoon());
  };
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.prependListener("request", ({ socket }, response) => {
    answers.set(response, socket);
    response.once("close", () => answers.delete(response));
    if (stopping) endWithAnswer(response, socket);
  });
  return Effect.callback((resume) => {
    stopping = true;
    server.close(() => resume(Effect.void));
    const busy = new Set(answers.values());
    for (const [response, socket] of answers) endWithAnswer(response, socket);
    for (const socket of sockets) if (!busy.has(socket)) socket.destroy();
  });
}
