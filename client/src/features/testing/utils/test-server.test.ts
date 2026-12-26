import { afterAll, afterEach, beforeAll, expect, inject, it, vi } from "vitest";
import {
  takeTestServer,
  type TestServerAccess,
} from "../../../../../testing/e2e/pglite/test-server";

let server: TestServerAccess;
beforeAll(async () => {
  server = await takeTestServer(inject("testServerPool"));
}, 60_000);
afterEach(() => void vi.useRealTimers());
afterAll(() => server.giveBack());

// Node closes an idle connection after 6 seconds, which would hide the wait.
it("answers each request while a test holds the timers", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  for (const number of [1, 2, 3]) {
    const { rows } = await server.sql.query("select $1::integer as number", [
      number,
    ]);
    expect(rows).toEqual([{ number }]);
  }
}, 5_000);
