import { Effect, Semaphore } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { UIServicesDeps } from "@/features/core/live/services/content-script/types";
import { requestFocusedEditorVoiceInput } from "@/features/keyboard-shortcuts/utils/editor-voice-input";
import {
  createMobileHotkeyDiagnosticRuntimeId,
  postMobileHotkeyDiagnostic,
} from "@/features/core/utils/mobile-hotkey-diagnostics";
import { isInsideEditor } from "@/features/core/utils/editor-detection";
import { convertNormalizedToSorensen } from "../utils/sorensen-conversion";
import type { KeyboardShortcut } from "@app/common/features/users/types";
import type {
  KeyboardShortcutsServiceInterface,
  ShortcutBindingOptions,
  ShortcutTriggerEvent,
} from "../types";

type Sorensen = (typeof import("@sofie-automation/sorensen"))["default"];

const loadSorensen = async (): Promise<Sorensen> => {
  const module = await import("@sofie-automation/sorensen");
  const defaultExport = module.default as Sorensen & {
    default?: Sorensen;
  };

  return typeof defaultExport.init === "function"
    ? defaultExport
    : (defaultExport.default as Sorensen);
};

export class SorensenKeyboardShortcutsService implements KeyboardShortcutsServiceInterface {
  private isInitialized = false;
  private startPromise: Promise<void> | null = null;
  // Counts the starts and stops, so an outdated start binds nothing.
  private runId = 0;
  // The library has one state, so its starts and stops take turns.
  private readonly turn = Semaphore.makeUnsafe(1);
  private sorensen: Sorensen | null = null;
  private readonly boundCombos = new Set<string>();
  private pendingBindings = new Map<
    string,
    {
      onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void;
      options?: ShortcutBindingOptions;
    }
  >();
  private readonly diagnosticsRuntimeId =
    createMobileHotkeyDiagnosticRuntimeId("keyboard-shortcuts");
  private diagnosticBindingSequence = 0;

  constructor(private readonly deps: Pick<UIServicesDeps, "document">) {}

  initialize(): Promise<void> {
    this.startPromise ??= runBoundaryEffect(this.startEffect(++this.runId));
    return this.startPromise;
  }

  private startEffect(runId: number): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.sorensen) {
        const sorensen = yield* Effect.tryPromise({
          try: loadSorensen,
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => sorensen.init(),
          catch: (error) => error,
        });
        this.sorensen = sorensen;
      }
      if (runId !== this.runId) return;
      yield* Effect.try({
        try: () => this.bindPendingShortcuts(),
        catch: (error) => error,
      });
    }).pipe(
      this.turn.withPermit,
      Effect.tapError(() =>
        Effect.sync(() => {
          if (runId === this.runId) this.startPromise = null;
        }),
      ),
      Effect.uninterruptible,
    );
  }

  private bindPendingShortcuts(): void {
    this.isInitialized = true;

    postMobileHotkeyDiagnostic({
      stage: "service-initialized",
      runtimeId: this.diagnosticsRuntimeId,
      details: { pendingBindingCount: this.pendingBindings.size },
    });

    for (const [shortcutCombo, binding] of this.pendingBindings.entries()) {
      this.bindWithSorensen(
        shortcutCombo,
        binding.onShortcutTriggered,
        binding.options,
      );
    }

    this.pendingBindings.clear();
  }

  cleanup(): Promise<void> {
    this.runId += 1;
    this.startPromise = null;
    this.isInitialized = false;
    this.pendingBindings.clear();
    // The library leaves its key listeners on the page when it stops, so a
    // combo that stays bound continues to run.
    for (const shortcutCombo of this.boundCombos) {
      this.sorensen?.unbind(shortcutCombo);
    }
    this.boundCombos.clear();
    return runBoundaryEffect(this.stopEffect());
  }

  private stopEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { sorensen } = this;
      if (!sorensen) return;
      this.sorensen = null;
      yield* Effect.tryPromise({
        try: () => sorensen.destroy(),
        catch: (error) => error,
      });
      postMobileHotkeyDiagnostic({
        stage: "service-cleaned-up",
        runtimeId: this.diagnosticsRuntimeId,
      });
    }).pipe(this.turn.withPermit, Effect.uninterruptible);
  }

  bindShortcut(
    shortcut: KeyboardShortcut,
    onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void,
    options?: ShortcutBindingOptions,
  ) {
    const shortcutCombos = this.getShortcutCombos(shortcut, options);

    if (!this.isInitialized) {
      for (const shortcutCombo of shortcutCombos) {
        this.pendingBindings.set(shortcutCombo, {
          onShortcutTriggered,
          options,
        });
        postMobileHotkeyDiagnostic({
          stage: "binding-queued",
          runtimeId: this.diagnosticsRuntimeId,
          shortcutCombo,
        });
      }
      return;
    }

    for (const shortcutCombo of shortcutCombos) {
      this.bindWithSorensen(shortcutCombo, onShortcutTriggered, options);
    }
  }

  private getShortcutCombos(
    shortcut: KeyboardShortcut,
    options?: ShortcutBindingOptions,
  ): string[] {
    const shortcutCombo = convertNormalizedToSorensen(shortcut);
    if (!shortcutCombo) {
      throw new Error("Invalid shortcut");
    }

    const baseCombo = [shortcutCombo];
    if (
      options?.allowShiftModifier !== true ||
      shortcut.some((part) => part.toLowerCase() === "shift")
    ) {
      return baseCombo;
    }

    return [...baseCombo, `Shift+${shortcutCombo}`];
  }

  private bindWithSorensen(
    shortcutCombo: string,
    onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void,
    options?: ShortcutBindingOptions,
  ) {
    if (!this.sorensen) {
      throw new Error("Keyboard shortcuts service is not initialized");
    }

    this.diagnosticBindingSequence += 1;
    const bindingId = `${this.diagnosticsRuntimeId}:binding:${this.diagnosticBindingSequence}`;
    postMobileHotkeyDiagnostic({
      stage: "binding-registered",
      runtimeId: this.diagnosticsRuntimeId,
      bindingId,
      shortcutCombo,
    });

    this.boundCombos.add(shortcutCombo);
    this.sorensen.bind(
      shortcutCombo,
      (event) => {
        if (!event.isTrusted) {
          return;
        }
        if (
          options?.allowInsideEditor !== true &&
          isInsideEditor(event, this.deps.document)
        ) {
          return;
        }
        event.preventDefault();
        if (
          options?.preferFocusedEditorVoiceInput === true &&
          requestFocusedEditorVoiceInput(this.deps.document, {
            cleanup: event.shiftKey,
            focusedElement: event.target,
          })
        ) {
          return;
        }
        postMobileHotkeyDiagnostic({
          stage: "shortcut-triggered",
          runtimeId: this.diagnosticsRuntimeId,
          bindingId,
          traceId: bindingId,
          shortcutCombo,
          details: { shiftKey: event.shiftKey },
        });
        onShortcutTriggered?.({
          shiftKey: event.shiftKey,
          diagnosticTraceId: bindingId,
        });
      },
      {
        global: true,
        preventDefaultPartials: false,
      },
    );
  }

  unbindShortcut(shortcut: KeyboardShortcut, options?: ShortcutBindingOptions) {
    const shortcutCombos = this.getShortcutCombos(shortcut, options);

    if (!this.isInitialized) {
      for (const shortcutCombo of shortcutCombos) {
        this.pendingBindings.delete(shortcutCombo);
      }
      return;
    }

    for (const shortcutCombo of shortcutCombos) {
      this.sorensen?.unbind(shortcutCombo);
      this.boundCombos.delete(shortcutCombo);
    }
  }
}
