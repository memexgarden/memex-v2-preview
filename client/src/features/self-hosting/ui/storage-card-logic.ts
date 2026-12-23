import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import type {
  InstanceStorageMode,
  InstanceStorageSettings,
  InstanceStorageUpdate,
} from "@app/common/features/self-hosting/utils/storage-settings";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type { AdminUpdateServiceInterface } from "../services/types";

type Inputs = {
  auth: Pick<AuthServiceInterface, "refreshIdToken">;
  publicOrigin: string;
};

type StorageFields = Omit<
  Extract<InstanceStorageUpdate, { mode: "s3" }>,
  "mode"
>;

type State = {
  loadState: TaskState;
  loadError: string | null;
  saveState: TaskState;
  saveError: string | null;
  settings: InstanceStorageSettings | null;
  mode: InstanceStorageMode;
  fields: StorageFields;
};

type Dependencies = {
  adminUpdate: Pick<AdminUpdateServiceInterface, "getStorage" | "saveStorage">;
  errorHandling: ErrorHandlingBackgroundRemoteInterface;
  initialInputs: Inputs;
};

export class StorageCardLogic extends Logic<Dependencies, State> {
  private readonly loadRequest = new LatestRequest(() => this.signal);

  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
        saveState: "pristine",
        saveError: null,
        settings: null,
        mode: "local",
        fields: {
          endpoint: "",
          bucket: "",
          region: "",
          accessKeyId: "",
          secretAccessKey: "",
        },
      },
    });
  }

  protected onInitialize(): Promise<void> {
    if (this.state.loadState === "running") {
      this.setState({ loadState: "pristine" });
    }
    return this.load();
  }

  protected onInputsChange(previous: Inputs): void {
    if (
      previous.publicOrigin !== this.currentInputs.publicOrigin ||
      previous.auth !== this.currentInputs.auth
    ) {
      void this.load();
    }
  }

  private sync(settings: InstanceStorageSettings): void {
    this.setState({
      settings,
      mode: settings.mode,
      fields: {
        endpoint: settings.endpoint,
        bucket: settings.bucket,
        region: settings.region,
        accessKeyId: "",
        secretAccessKey: "",
      },
    });
  }

  private report(error: unknown, action: "load" | "save"): void {
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: `self-hosting:storage-${action}`,
        errorClass: "yellow",
      },
    });
  }

  load = (): Promise<void> => {
    const signal = this.loadRequest.start();
    return runTask({
      task: () => this.loadEffect(signal),
      signal,
      deps: this.deps,
      name: "load",
    }).then(() => undefined);
  };

  private loadEffect(signal: AbortSignal): Effect.Effect<void, unknown> {
    const { auth, publicOrigin } = this.currentInputs;
    return Effect.gen({ self: this }, function* () {
      this.setState({ loadState: "running", loadError: null });
      const session = yield* Effect.tryPromise({
        try: () => auth.refreshIdToken(),
        catch: (error) => error,
      });
      if (signal.aborted || this.signal.aborted) return;
      const settings = yield* Effect.tryPromise({
        try: (requestSignal) =>
          this.deps.adminUpdate.getStorage({
            publicOrigin,
            accessToken: session.accessToken,
            signal: combineSignals(signal, requestSignal),
          }),
        catch: (error) => error,
      });
      if (
        signal.aborted ||
        this.signal.aborted ||
        this.currentInputs.publicOrigin !== publicOrigin
      ) {
        return;
      }
      this.sync(settings);
      this.setState({ loadState: "success" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted || this.signal.aborted) return;
          this.report(error, "load");
          this.setState({
            loadState: "error",
            loadError: error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  setMode = (mode: InstanceStorageMode): void => {
    this.setState({ mode, saveError: null });
  };

  setField = (field: keyof StorageFields, value: string): void => {
    this.setState({
      fields: { ...this.state.fields, [field]: value },
      saveError: null,
    });
  };

  save = (): Promise<void> => {
    const { settings, mode, fields, saveState } = this.state;
    if (!settings?.editable || saveState === "running") {
      return Promise.resolve();
    }
    const update: InstanceStorageUpdate =
      mode === "s3" ? { mode, ...fields } : { mode };
    const { auth, publicOrigin } = this.currentInputs;

    return this.executeTask("save", () =>
      this.saveEffect({ auth, publicOrigin, update }),
    );
  };

  private saveEffect({
    auth,
    publicOrigin,
    update,
  }: {
    auth: Inputs["auth"];
    publicOrigin: string;
    update: InstanceStorageUpdate;
  }): Effect.Effect<void, unknown> {
    // Rule W: the admin saved these storage settings, so the save must finish after the card closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const session = yield* Effect.tryPromise({
          try: () => auth.refreshIdToken(),
          catch: (error) => error,
        });
        const saved = yield* Effect.tryPromise({
          try: () =>
            this.deps.adminUpdate.saveStorage({
              publicOrigin,
              accessToken: session.accessToken,
              payload: update,
            }),
          catch: (error) => error,
        });
        if (
          this.signal.aborted ||
          this.currentInputs.publicOrigin !== publicOrigin
        ) {
          return;
        }
        this.sync(saved);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.report(error, "save");
          }),
        ),
      ),
    );
  }
}
