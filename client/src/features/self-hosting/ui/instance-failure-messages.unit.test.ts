// @vitest-environment happy-dom
import type { DetachedWindowAPI } from "happy-dom";
import type { Effect } from "effect";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { AdminUpdateService } from "../services/admin-update-service";
import { SelfHostingAdminLogic } from "./self-hosting-admin-logic";

type Send = (publicOrigin: string) => Effect.Effect<unknown, unknown>;

const NOT_ANSWERING = "The Memex server does not answer at the moment.";
const TRY_LATER = `${NOT_ANSWERING} Try again later.`;
const CHECK_CHANGE = `${NOT_ANSWERING} If you made a change, check if it was saved before you try again.`;
const NOT_DONE = "The Memex server could not do this.";
const NOT_MEMEX =
  "The answer did not come from a Memex server. Try again later.";

/** Starts a server that gives one answer to each request of its own page. */
async function startAnsweringServer({
  status,
  body = "<h1>Gateway</h1>",
}: {
  status: number;
  body?: string;
}): Promise<string> {
  const server = createServer((_request, response) => {
    response.writeHead(status);
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const publicOrigin = `http://127.0.0.1:${port}`;
  const { happyDOM } = window as typeof window & {
    happyDOM: DetachedWindowAPI;
  };
  happyDOM.setURL(publicOrigin);
  return publicOrigin;
}

const admin = new AdminUpdateService();
const accessToken = "token-1";
const loadStorage: Send = (publicOrigin) =>
  admin.getStorage({ publicOrigin, accessToken });
const saveStorage: Send = (publicOrigin) =>
  admin.saveStorage({ publicOrigin, accessToken, payload: {} as never });
const readSetup: Send = (publicOrigin) => admin.setupState(publicOrigin);
const createAdmin: Send = (publicOrigin) =>
  admin.createSetupAdmin({ publicOrigin, email: "a@b.test", password: "" });
const loadPrices: Send = (publicOrigin) => admin.getPrices(publicOrigin);

const failureOf = (send: Send, publicOrigin: string) =>
  runBoundaryEffect(send(publicOrigin)).then(
    () => null,
    (error: unknown) => error,
  );

it.each<[string, Send, number, string]>([
  ["a load", loadStorage, 500, TRY_LATER],
  ["a load", loadStorage, 503, TRY_LATER],
  ["a load", loadStorage, 404, NOT_DONE],
  ["the setup check", readSetup, 502, TRY_LATER],
  ["a save", saveStorage, 500, NOT_DONE],
  ["a save", saveStorage, 502, CHECK_CHANGE],
  ["a save", saveStorage, 504, CHECK_CHANGE],
  ["a save", saveStorage, 524, CHECK_CHANGE],
  ["the first admin", createAdmin, 503, CHECK_CHANGE],
  [
    "a save",
    saveStorage,
    403,
    "The server did not allow this. Sign in again, then try once more.",
  ],
  ["the first admin", createAdmin, 403, "The server did not allow this."],
  [
    "the prices",
    loadPrices,
    502,
    "Memex could not read the prices of memex.garden. Try again later.",
  ],
])(
  "explains %s without a status number, and keeps it for the report (%#)",
  async (_name, send, status, message) => {
    const publicOrigin = await startAnsweringServer({ status });
    expect(await failureOf(send, publicOrigin)).toMatchObject({
      message,
      status,
    });
  },
);

it.each([
  ["a web page", loadStorage, "<h1>Welcome</h1>"],
  ["a list", saveStorage, "[]"],
  ["a web page as the setup state", readSetup, "<h1>Welcome</h1>"],
])("says that %s is no answer of a Memex server", async (_name, send, body) => {
  const publicOrigin = await startAnsweringServer({ status: 200, body });
  expect(await failureOf(send, publicOrigin)).toMatchObject({
    message: NOT_MEMEX,
    status: 200,
    code: "ANSWER_NOT_JSON_OBJECT",
  });
});

it("shows the reason that the server gives", async () => {
  const publicOrigin = await startAnsweringServer({
    status: 502,
    body: JSON.stringify({ message: "The bucket does not exist." }),
  });
  expect(await failureOf(saveStorage, publicOrigin)).toMatchObject({
    message: "The bucket does not exist.",
    status: 502,
  });
});

it("explains a failed status load and a failed backup request, and reports the status", async () => {
  const publicOrigin = await startAnsweringServer({ status: 502 });
  const emitDetached = vi.fn();
  const logic = new SelfHostingAdminLogic({
    errorHandling: { events: { emitDetached } },
    features: {
      state: { backupsByOrigin: {}, backupsLoadErrorByOrigin: {} },
      subscribe: () => () => undefined,
      holdBackups: () => () => undefined,
      ensureBackups: async () => undefined,
      refreshBackups: async () => undefined,
    },
    initialInputs: {
      auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
      runtime: { publicOrigin },
    },
  } as never);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await vi.waitFor(() =>
    expect(logic.state.error).toEqual({
      action: "refresh",
      message: TRY_LATER,
    }),
  );

  await logic.requestBackup();
  expect(logic.state.error).toEqual({
    action: "backup",
    message: CHECK_CHANGE,
  });
  expect(emitDetached.mock.calls.map(([event]) => event)).toMatchObject([
    {
      error: { status: 502 },
      options: { context: "instance-admin-refresh" },
    },
    { error: { status: 502 }, options: { context: "instance-admin-backup" } },
  ]);
});
