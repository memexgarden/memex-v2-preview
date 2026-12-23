import { Effect } from "effect";
import net from "node:net";

export function isPortListeningOnLoopback(port) {
  return Effect.callback((resume) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const finish = (listening) => {
      socket.removeAllListeners();
      socket.destroy();
      resume(Effect.succeed(listening));
    };
    socket.setTimeout(250);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    return Effect.sync(() => socket.destroy());
  });
}

function canBindLoopbackPort(port) {
  return Effect.callback((resume) => {
    const probe = net.createServer();
    probe.unref();
    probe.once("error", (error) => {
      resume(
        Effect.succeed(
          error?.code !== "EADDRINUSE" && error?.code !== "EACCES",
        ),
      );
    });
    probe.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      probe.close(() => resume(Effect.succeed(true)));
    });
    return Effect.sync(() => probe.close());
  });
}

export const assertPortAvailable = Effect.fnUntraced(
  function* (port, serviceName, config) {
    if (!Number.isInteger(port) || port <= 0) return;
    const listening = yield* isPortListeningOnLoopback(port);
    const bindable = listening ? false : yield* canBindLoopbackPort(port);
    if (listening || !bindable) {
      const offsetHint =
        config?.mode === "local"
          ? ` Stop the process using port ${port} or pass --port-offset <N> (currently ${config.portOffset ?? 0}).`
          : ` Stop the process using port ${port} or configure a different port.`;
      return yield* Effect.fail(
        new Error(
          `Cannot start "${serviceName}": port ${port} is already in use on 127.0.0.1.${offsetHint}`,
        ),
      );
    }
  },
);

export const assertServicePortsAvailable = Effect.fnUntraced(
  function* (service, config) {
    const ports = [
      service.port,
      ...(Array.isArray(service.extraPorts) ? service.extraPorts : []),
    ].filter(
      (port, index, list) =>
        Number.isInteger(port) && port > 0 && list.indexOf(port) === index,
    );
    for (const port of ports) {
      yield* assertPortAvailable(port, service.name, config);
    }
  },
);
