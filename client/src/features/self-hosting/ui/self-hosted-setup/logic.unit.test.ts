// @vitest-environment happy-dom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { AdminUpdateService } from "../../services/admin-update-service";
import { InstanceSetupLogic } from "./logic";

const ORIGIN = "https://team.example";
const PENDING = {
  needsAdmin: false,
  instanceSetupPending: true,
  publicOrigin: ORIGIN,
  oauthProviders: [],
  defaults: { socialProviderMode: "disabled" },
};
const DONE = { ...PENDING, instanceSetupPending: false };
const RESTART_POLL_MS = 1_500;

type Answer = () => Promise<Response>;

/** The setup page of an admin, with the real Service and the network as its outer side. */
function openSetup() {
  const answers = new Map<string, Answer>([
    ["GET /api/setup/state", async () => Response.json(PENDING)],
    ["GET /api/admin/status", async () => Response.json({})],
    [
      "POST /api/setup/features",
      async () => Response.json({ restarting: true }),
    ],
  ]);
  const requests: string[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const request = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
    requests.push(request);
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(init.signal?.reason),
      );
      answers.get(request)!().then(resolve, reject);
    });
  });
  const captureError = vi.fn();
  const logic = new InstanceSetupLogic({
    adminUpdate: new AdminUpdateService(),
    bgModules: {
      auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
      errorHandling: { events: { emitDetached: captureError } },
    },
    initialInputs: { userId: "admin", hasAuthSession: true },
  } as never);
  onTestFinished(() => logic.cleanup());
  const hold = (request: string) => {
    const answer = Promise.withResolvers<Response>();
    answers.set(request, () => answer.promise);
    return answer;
  };
  const respond = (request: string, body: object, status = 200) =>
    answers.set(request, async () => Response.json(body, { status }));
  const count = (request: string) =>
    requests.filter((entry) => entry === request).length;
  const submit = () => {
    for (let step = 0; step < 3; step += 1)
      logic.submit({ preventDefault: () => undefined });
  };
  /** The page hides and shows again, as React does with a kept route. */
  const showAgain = async ({ stop = true } = {}) => {
    const stopped = logic.cleanup();
    if (stop) {
      await stopped;
      await settle();
    }
    void logic.initialize();
    await settle();
  };
  return { logic, captureError, hold, respond, count, submit, showAgain };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  Reflect.set(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL, {
    instanceId: "instance",
    publicOrigin: ORIGIN,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL);
});

describe("check of the instance", () => {
  it("shows the setup steps to the admin only", async () => {
    const { logic } = openSetup();
    await logic.initialize();
    expect(logic.state).toMatchObject({ phase: "setup", publicOrigin: ORIGIN });

    const other = openSetup();
    other.respond("GET /api/admin/status", {}, 403);
    await other.logic.initialize();
    expect(other.logic.state.phase).toBe("personal");
  });

  it.each([
    ["at once", false],
    ["after it stopped", true],
  ])("runs again when the page shows again %s", async (_name, stop) => {
    const { logic, hold, respond, captureError, showAgain } = openSetup();
    hold("GET /api/setup/state");
    void logic.initialize().catch(() => undefined);
    await settle();
    respond("GET /api/setup/state", PENDING);
    await showAgain({ stop });

    expect(logic.state).toMatchObject({ phase: "setup", error: null });
    expect(captureError).not.toHaveBeenCalled();
  });

  it("does not show the failure of the previous account", async () => {
    const { logic, hold, captureError } = openSetup();
    const first = hold("GET /api/admin/status");
    void logic.initialize();
    await settle();
    hold("GET /api/admin/status");
    logic.receiveInputs({ userId: "other", hasAuthSession: true });
    first.reject(new Error("Offline"));
    await settle();

    expect(logic.state).toMatchObject({ phase: "checking", error: null });
    expect(captureError).not.toHaveBeenCalled();
  });

  it("shows a failed check and repeats it", async () => {
    const { logic, respond, captureError } = openSetup();
    respond("GET /api/setup/state", { message: "Starting" }, 503);
    await logic.initialize();
    expect(logic.state).toMatchObject({ phase: "checking", error: "Starting" });
    expect(captureError).toHaveBeenCalledTimes(1);

    respond("GET /api/setup/state", PENDING);
    logic.retry();
    await settle();
    expect(logic.state).toMatchObject({ phase: "setup", error: null });
  });
});

describe("save of the setup", () => {
  const SAVE = "POST /api/setup/features";

  it("waits until the instance runs with the setup", async () => {
    const { logic, respond, submit } = openSetup();
    await logic.initialize();
    submit();
    await settle();
    expect(logic.state).toMatchObject({
      phase: "restarting",
      submitting: false,
    });
    respond("GET /api/setup/state", { message: "Restarting" }, 502);
    await vi.advanceTimersByTimeAsync(RESTART_POLL_MS);
    expect(logic.state.phase).toBe("restarting");
    respond("GET /api/setup/state", DONE);
    await vi.advanceTimersByTimeAsync(RESTART_POLL_MS);
    expect(logic.state).toMatchObject({ phase: "personal", error: null });
  });

  it("reports a failure one time after the page closes", async () => {
    const { logic, hold, submit, captureError } = openSetup();
    await logic.initialize();
    const save = hold(SAVE);
    submit();
    await settle();
    await logic.cleanup();
    save.resolve(Response.json({ message: "Disk full" }, { status: 500 }));
    await settle();

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        error: expect.objectContaining({ message: "Disk full" }),
        options: {
          context: "self-hosted-setup-save-features",
          errorClass: "yellow",
        },
      }),
    );
  });

  it("can be sent again when it failed while the page was hidden", async () => {
    const { logic, hold, respond, submit, count } = openSetup();
    await logic.initialize();
    const save = hold(SAVE);
    submit();
    await settle();
    await logic.cleanup();
    save.reject(new Error("Offline"));
    await settle();
    await logic.initialize();
    expect(logic.state).toMatchObject({ phase: "setup", submitting: false });

    respond(SAVE, { restarting: true });
    submit();
    await settle();
    expect(count(SAVE)).toBe(2);
    expect(logic.state.phase).toBe("restarting");
  });

  it("continues when the page shows again", async () => {
    const { logic, hold, respond, submit, showAgain, count } = openSetup();
    await logic.initialize();
    const save = hold(SAVE);
    submit();
    await settle();
    await showAgain();
    expect(logic.state).toMatchObject({ phase: "setup", submitting: true });
    save.resolve(Response.json({ restarting: true }));
    await settle();
    expect(logic.state.phase).toBe("restarting");

    await showAgain();
    respond("GET /api/setup/state", DONE);
    await vi.advanceTimersByTimeAsync(RESTART_POLL_MS);
    expect(logic.state.phase).toBe("personal");
    expect(count(SAVE)).toBe(1);
  });
});

describe("sign-in check of a provider", () => {
  const VERIFY = "POST /api/setup/provider-verification";

  it("can start again after the page was hidden", async () => {
    const { logic, hold, count, showAgain, captureError } = openSetup();
    vi.spyOn(window, "open").mockReturnValue({ close: vi.fn() } as never);
    hold(VERIFY);
    await logic.initialize();
    logic.openConnection("google");
    logic.setConnectionClientId("google-id");
    logic.setConnectionKey("google-secret");
    logic.verifyCredentials();
    await settle();
    expect(logic.state.verifyingCredentials).toBe(true);
    await showAgain();

    expect(logic.state.verifyingCredentials).toBe(false);
    logic.verifyCredentials();
    await settle();
    expect(count(VERIFY)).toBe(2);
    expect(captureError).not.toHaveBeenCalled();
  });
});
