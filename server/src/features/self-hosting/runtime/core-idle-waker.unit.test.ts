import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { startCoreIdleWaker } from "./core-idle-waker";

it("closes the database connection of a check when core stops", async () => {
  // A database that accepts connections and never answers.
  const database = createServer();
  database.listen(0, "127.0.0.1");
  await once(database, "listening");
  const { port } = database.address() as AddressInfo;
  const connected = once(database, "connection") as Promise<[Socket]>;
  const waker = startCoreIdleWaker(
    {
      MEMEX_IDLE_SLEEP_MINUTES: "10",
      MEMEX_DATABASE_URL: `postgres://core@127.0.0.1:${port}/memex`,
    },
    { resumeInterruptedSaves: async () => undefined },
  );
  const [socket] = await connected;
  onTestFinished(() => {
    socket.destroy();
    database.close();
  });
  socket.on("error", () => undefined);
  socket.resume();
  const closed = once(socket, "close").then(() => "closed");

  await waker!.stop();

  // The connection attempt itself would give up only after ten seconds.
  expect(
    await Promise.race([
      closed,
      new Promise((resolve) => setTimeout(resolve, 2_000, "still open")),
    ]),
  ).toBe("closed");
});
