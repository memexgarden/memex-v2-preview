import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type {
  MemexPerformanceCatalogue,
  MemexPerformanceOperationResult,
  MemexPerformancePendingRequest,
  MemexPerformanceSelectionId,
  MemexPerformanceSettingDefinition,
  MemexPerformanceSettingValue,
  MemexPerformanceSettingsDocument,
  MemexPerformanceStatusResponse,
} from "@app/common/features/self-hosting/utils/performance";
import {
  buildNumericInputText,
  buildValuesFromPreset,
  deriveSyncedDraft,
  isAbortError,
  validateNumericSetting,
} from "./performance-card-draft";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { AdminUpdateServiceInterface } from "../services/types";

const PENDING_POLL_INTERVAL_MS = 3_000;
const PENDING_POLL_TIMEOUT_MS = 10_000;

const SERVICE_LABELS: Record<string, string> = {
  postgres: "Postgres",
  rest: "Database API (PostgREST)",
  qdrant: "Search index (Qdrant)",
  realtime: "Realtime",
  gateway: "Gateway",
  "object-storage": "Object storage",
  workers: "Background workers",
  auth: "Auth",
  "storage-gateway": "Storage gateway",
  "functions-always-on": "Always-on functions",
  "functions-serverless": "Serverless functions",
  "provider-runtime": "Provider runtime",
};

export function formatPerformanceServiceName(service: string): string {
  return SERVICE_LABELS[service] ?? service;
}

export function formatSettingRestartText(
  setting: MemexPerformanceSettingDefinition,
): string {
  if (setting.restartServices.length === 0) {
    return "Applies without restart";
  }
  const labels = setting.restartServices.map((service, index) => {
    const label = formatPerformanceServiceName(service);
    if (index === 0) return label;
    return label.charAt(0).toLowerCase() + label.slice(1);
  });
  return `Restarts ${labels.join(", ")}`;
}

export interface PerformanceChangeSummary {
  hasChanges: boolean;
  changedSettingIds: string[];
  downtimeServices: string[];
  noDowntimeServices: string[];
}

export function computePerformanceChanges(params: {
  catalogue: MemexPerformanceCatalogue | null;
  current: MemexPerformanceSettingsDocument | null;
  selectedPreset: MemexPerformanceSelectionId | null;
  draftValues: Record<string, MemexPerformanceSettingValue>;
}): PerformanceChangeSummary {
  const { catalogue, current, selectedPreset, draftValues } = params;
  if (!catalogue || !selectedPreset) {
    return {
      hasChanges: false,
      changedSettingIds: [],
      downtimeServices: [],
      noDowntimeServices: [],
    };
  }

  const changedSettings = current
    ? catalogue.settings.filter(
        (setting) => current.values[setting.id] !== draftValues[setting.id],
      )
    : catalogue.settings;

  const hasChanges =
    current === null ||
    changedSettings.length > 0 ||
    (selectedPreset !== "custom" && selectedPreset !== current.preset);

  const downtimeSet = new Set<string>();
  const allServiceOrder: string[] = [];
  const seenServices = new Set<string>();

  for (const setting of changedSettings) {
    for (const service of setting.restartServices) {
      if (!seenServices.has(service)) {
        seenServices.add(service);
        allServiceOrder.push(service);
      }
      if (setting.downtime) {
        downtimeSet.add(service);
      }
    }
  }

  const downtimeServices = allServiceOrder.filter((service) =>
    downtimeSet.has(service),
  );
  const noDowntimeServices = allServiceOrder.filter(
    (service) => !downtimeSet.has(service),
  );

  return {
    hasChanges,
    changedSettingIds: changedSettings.map((setting) => setting.id),
    downtimeServices,
    noDowntimeServices,
  };
}

export type PerformanceCardInputs = {
  auth: Pick<AuthServiceInterface, "refreshIdToken">;
};

export type PerformanceCardDependencies = {
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
  adminUpdate: AdminUpdateServiceInterface;
  initialInputs: PerformanceCardInputs;
};

export interface PerformanceCardState {
  loadState: TaskState;
  loadError: string | null;
  applyState: TaskState;
  applyError: string | null;
  pollError: string | null;
  catalogue: MemexPerformanceCatalogue | null;
  current: MemexPerformanceSettingsDocument | null;
  pending: MemexPerformancePendingRequest | null;
  lastResult: MemexPerformanceOperationResult | null;
  selectedPreset: MemexPerformanceSelectionId | null;
  draftValues: Record<string, MemexPerformanceSettingValue>;
  numericInputText: Record<string, string>;
  fieldErrors: Record<string, string>;
}

export class PerformanceCardLogic extends Logic<
  PerformanceCardDependencies,
  PerformanceCardState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private readonly publicOrigin = getMemexWebRuntimeConfig()?.publicOrigin;
  private loadRequest = new LatestRequest(this.signal);
  private stopPolling: (() => void) | null = null;
  private pendingPollInFlight = false;
  private capturedFailureRequestId: string | null = null;

  constructor(deps: PerformanceCardDependencies) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
        applyState: "pristine",
        applyError: null,
        pollError: null,
        catalogue: null,
        current: null,
        pending: null,
        lastResult: null,
        selectedPreset: null,
        draftValues: {},
        numericInputText: {},
        fieldErrors: {},
      },
      plugins: {
        confirmation: () => new ConfirmationDialogPlugin({}),
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.loadRequest = new LatestRequest(this.signal);
    this.pendingPollInFlight = false;
    if (this.state.loadState === "running") {
      this.setState({ loadState: "pristine" });
    }
    await this.load();
  }

  protected onInputsChange(previous: PerformanceCardInputs): void {
    if (previous.auth !== this.currentInputs.auth) {
      void this.load();
    }
  }

  load = (): Promise<void> => {
    const publicOrigin = this.publicOrigin;
    if (publicOrigin === undefined) {
      this.setState({
        loadState: "error",
        loadError: "Self-hosted runtime configuration is missing.",
      });
      return Promise.resolve();
    }

    const signal = this.loadRequest.start();
    return runTask({
      task: () => this.loadEffect(publicOrigin, signal),
      signal,
      deps: this.deps,
      name: "load",
    }).then(() => undefined);
  };

  private loadEffect(
    publicOrigin: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({ loadState: "running", loadError: null });
      const session = yield* Effect.tryPromise({
        try: () => this.currentInputs.auth.refreshIdToken(),
        catch: (error) => error,
      });
      if (this.signal.aborted || signal.aborted) return;
      const response = yield* Effect.tryPromise({
        try: (requestSignal) =>
          this.deps.adminUpdate.getPerformance({
            publicOrigin,
            accessToken: session.accessToken,
            signal: combineSignals(signal, requestSignal),
          }),
        catch: (error) => error,
      });
      if (this.signal.aborted || signal.aborted) return;
      this.applyLoadedResponse(response, true);
      this.setState({ loadState: "success" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (this.signal.aborted || signal.aborted || isAbortError(error)) {
            return;
          }
          this.captureError(error, "self-hosting:performance-load");
          this.setState({
            loadState: "error",
            loadError: error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  selectPreset = (nextValues: string[]): void => {
    const catalogue = this.state.catalogue;
    if (
      !catalogue ||
      this.state.pending ||
      this.state.applyState === "running"
    ) {
      return;
    }
    const next = nextValues[nextValues.length - 1] as
      MemexPerformanceSelectionId | undefined;
    if (!next) return;

    if (next === "custom") {
      this.setState({
        selectedPreset: "custom",
        applyError: null,
      });
      return;
    }

    const nextDraftValues = buildValuesFromPreset(catalogue, next);
    this.setState({
      selectedPreset: next,
      draftValues: nextDraftValues,
      numericInputText: buildNumericInputText(catalogue, nextDraftValues),
      fieldErrors: {},
      applyError: null,
    });
  };

  setNumericInput = (settingId: string, rawText: string): void => {
    const catalogue = this.state.catalogue;
    if (
      !catalogue ||
      this.state.pending ||
      this.state.applyState === "running"
    ) {
      return;
    }
    const setting = catalogue.settings.find((item) => item.id === settingId);
    if (!setting) return;

    const validation = validateNumericSetting(setting, rawText);
    const nextNumericInputText = {
      ...this.state.numericInputText,
      [settingId]: rawText,
    };
    const nextFieldErrors = { ...this.state.fieldErrors };
    const nextDraftValues = { ...this.state.draftValues };

    if (validation.error !== null) {
      nextFieldErrors[settingId] = validation.error;
    } else {
      delete nextFieldErrors[settingId];
      nextDraftValues[settingId] = validation.value;
    }

    this.setState({
      selectedPreset: "custom",
      draftValues: nextDraftValues,
      numericInputText: nextNumericInputText,
      fieldErrors: nextFieldErrors,
      applyError: null,
    });
  };

  setBooleanValue = (settingId: string, checked: boolean): void => {
    if (
      !this.state.catalogue ||
      this.state.pending ||
      this.state.applyState === "running"
    ) {
      return;
    }
    const nextFieldErrors = { ...this.state.fieldErrors };
    delete nextFieldErrors[settingId];
    this.setState({
      selectedPreset: "custom",
      draftValues: {
        ...this.state.draftValues,
        [settingId]: checked,
      },
      fieldErrors: nextFieldErrors,
      applyError: null,
    });
  };

  setEnumValue = (settingId: string, value: string | null): void => {
    if (
      value === null ||
      !this.state.catalogue ||
      this.state.pending ||
      this.state.applyState === "running"
    ) {
      return;
    }
    const nextFieldErrors = { ...this.state.fieldErrors };
    delete nextFieldErrors[settingId];
    this.setState({
      selectedPreset: "custom",
      draftValues: {
        ...this.state.draftValues,
        [settingId]: value,
      },
      fieldErrors: nextFieldErrors,
      applyError: null,
    });
  };

  apply = async (): Promise<void> => {
    const publicOrigin = this.publicOrigin;
    const {
      catalogue,
      current,
      selectedPreset,
      draftValues,
      fieldErrors,
      pending,
    } = this.state;
    if (
      publicOrigin === undefined ||
      !catalogue ||
      !selectedPreset ||
      pending ||
      Object.keys(fieldErrors).length > 0
    ) {
      return;
    }

    const changes = computePerformanceChanges({
      catalogue,
      current,
      selectedPreset,
      draftValues,
    });
    if (!changes.hasChanges) return;

    const descriptionParts: string[] = [];
    if (selectedPreset === "custom") {
      const count = changes.changedSettingIds.length;
      descriptionParts.push(
        `Apply custom performance settings (${count} ${count === 1 ? "setting" : "settings"} changed).`,
      );
    } else {
      const presetLabel =
        catalogue.presets.find((preset) => preset.id === selectedPreset)
          ?.label ?? selectedPreset;
      descriptionParts.push(`Apply the ${presetLabel} performance preset.`);
    }

    if (changes.downtimeServices.length > 0) {
      descriptionParts.push(
        `Restarts with brief downtime: ${changes.downtimeServices
          .map(formatPerformanceServiceName)
          .join(", ")}.`,
      );
    }
    if (changes.noDowntimeServices.length > 0) {
      descriptionParts.push(
        `Restarts without downtime: ${changes.noDowntimeServices
          .map(formatPerformanceServiceName)
          .join(", ")}.`,
      );
    }
    if (
      changes.downtimeServices.length === 0 &&
      changes.noDowntimeServices.length === 0
    ) {
      descriptionParts.push("No services need to restart.");
    }

    const hasRestarts =
      changes.downtimeServices.length > 0 ||
      changes.noDowntimeServices.length > 0;

    const confirmed = await this.plugins.confirmation.request({
      title: "Apply performance settings?",
      description: descriptionParts.join(" "),
      confirmLabel: hasRestarts ? "Apply and restart" : "Apply settings",
    });
    if (!confirmed || this.signal.aborted) return;

    const payload = {
      preset: selectedPreset,
      values: { ...draftValues },
    };

    await this.executeTask("apply", () =>
      this.applyEffect(publicOrigin, payload),
    );
  };

  private applyEffect(
    publicOrigin: string,
    payload: {
      preset: MemexPerformanceSelectionId;
      values: Record<string, MemexPerformanceSettingValue>;
    },
  ): Effect.Effect<void, unknown> {
    // Rule W: the user applied these settings, so the save finishes after the view closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const session = yield* Effect.tryPromise({
          try: () => this.currentInputs.auth.refreshIdToken(),
          catch: (error) => error,
        });
        const response = yield* Effect.tryPromise({
          try: () =>
            this.deps.adminUpdate.savePerformance({
              publicOrigin,
              accessToken: session.accessToken,
              payload,
            }),
          catch: (error) => error,
        });
        if (this.signal.aborted) return;
        this.applyLoadedResponse(response, true);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.captureError(error, "self-hosting:performance-apply");
            if (!this.signal.aborted && this.state.catalogue) {
              const reverted = deriveSyncedDraft(
                this.state.catalogue,
                this.state.current,
              );
              this.setState({
                selectedPreset: reverted.selectedPreset,
                draftValues: reverted.draftValues,
                numericInputText: reverted.numericInputText,
                fieldErrors: {},
              });
            }
          }),
        ),
      ),
    );
  }

  private applyLoadedResponse(
    response: MemexPerformanceStatusResponse,
    syncDraft: boolean,
  ): void {
    const draftPatch = syncDraft
      ? {
          ...deriveSyncedDraft(response.catalogue, response.current),
          fieldErrors: {},
        }
      : {};

    this.setState({
      catalogue: response.catalogue,
      current: response.current,
      pending: response.pending,
      lastResult: response.lastResult,
      pollError: null,
      ...draftPatch,
    });

    if (response.pending) {
      this.startPendingPolling();
    } else {
      this.stopPendingPolling();
      if (
        response.lastResult?.status === "failed" &&
        this.capturedFailureRequestId !== response.lastResult.requestId
      ) {
        this.capturedFailureRequestId = response.lastResult.requestId;
        this.captureError(
          new Error(
            response.lastResult.error ?? "Applying performance settings failed",
          ),
          "self-hosting:performance-operation-failed",
        );
      }
    }
  }

  private startPendingPolling(): void {
    if (this.stopPolling) return;
    const timer = window.setInterval(
      () => void this.pollPending(),
      PENDING_POLL_INTERVAL_MS,
    );
    this.stopPolling = this.registerCleanup(() => {
      window.clearInterval(timer);
      this.stopPolling = null;
    });
  }

  private stopPendingPolling(): void {
    this.stopPolling?.();
  }

  private pollPending = (): Promise<void> => {
    const publicOrigin = this.publicOrigin;
    if (
      publicOrigin === undefined ||
      this.signal.aborted ||
      this.pendingPollInFlight ||
      this.state.loadState === "running"
    ) {
      return Promise.resolve();
    }
    const signal = this.loadRequest.start();
    this.pendingPollInFlight = true;
    return runTask({
      task: () => this.pollPendingEffect(publicOrigin, signal),
      signal,
      deps: this.deps,
      name: "pollPending",
    })
      .finally(() => {
        this.pendingPollInFlight = false;
      })
      .then(() => undefined);
  };

  private pollPendingEffect(
    publicOrigin: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const session = yield* Effect.tryPromise({
        try: () => this.currentInputs.auth.refreshIdToken(),
        catch: (error) => error,
      });
      if (this.signal.aborted || signal.aborted) return;
      const response = yield* Effect.tryPromise({
        try: (requestSignal) =>
          this.deps.adminUpdate.getPerformance({
            publicOrigin,
            accessToken: session.accessToken,
            signal: combineSignals(
              signal,
              requestSignal,
              AbortSignal.timeout(PENDING_POLL_TIMEOUT_MS),
            ),
          }),
        catch: (error) => error,
      });
      if (this.signal.aborted || signal.aborted) return;
      const finishedNow =
        this.state.pending !== null && response.pending === null;
      this.applyLoadedResponse(response, finishedNow);
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (this.signal.aborted || signal.aborted || isAbortError(error)) {
            return;
          }
          this.captureError(error, "self-hosting:performance-poll");
          this.setState({
            pollError:
              error instanceof Error
                ? error.message
                : "Could not check performance update status.",
          });
        }),
      ),
    );
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }
}
