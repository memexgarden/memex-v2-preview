import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { UserDoc } from "@app/common/features/users/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { BaseGlobalUILogicType } from "@/features/core/live/ui/types";
import {
  getFeaturebaseHelpUrl,
  hasFeaturebaseJwtToken,
} from "@/features/core/utils/featurebase-url";
import { toastManager } from "@/features/core/ui/coss/toast";

// A toast shows a few lines at most; the full error is in the error system.
const MAX_TOAST_MESSAGE_LENGTH = 240;

function capToastMessage(message: string): string {
  return message.length > MAX_TOAST_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_TOAST_MESSAGE_LENGTH - 1).trimEnd()}…`
    : message;
}

type ShownError = {
  id: string;
  message: string;
  staysAfterAccountChange?: true;
};

export interface ErrorBoxLogicState {
  errors: ShownError[];
  openHelpDeskState: TaskState;
  openHelpDeskError: string | null;
}

export interface ErrorBoxLogicDependencies extends ExtUIContextType<BaseGlobalUILogicType> {}

type ErrorBoxLogicInputs = Omit<
  ErrorBoxLogicDependencies,
  | "services"
  | "globalLogic"
  | "bgModules"
  | "storage"
  | "globalState"
  | "events"
> & {
  onListening?: (signal: AbortSignal) => void;
  /** Replaces the help desk, which needs the user's account. */
  onOpenHelpDesk?: () => void;
  readUser: () =>
    Pick<UserDoc, "id" | "featurebaseJwtToken"> | null | undefined;
};

export class ErrorBoxLogic extends Logic<
  Pick<
    ErrorBoxLogicDependencies,
    "services" | "bgModules" | "storage" | "events"
  > & {
    initialInputs: ErrorBoxLogicInputs;
  },
  ErrorBoxLogicState
> {
  private keyboardListenerCleanup: (() => void) | null = null;

  constructor(
    deps: Pick<
      ErrorBoxLogicDependencies,
      "services" | "bgModules" | "storage" | "events"
    > & {
      initialInputs: ErrorBoxLogicInputs;
    },
  ) {
    super({
      deps,
      initialState: {
        errors: [],
        openHelpDeskState: "pristine",
        openHelpDeskError: null,
      },
    });
  }

  protected async onInitialize() {
    this.listen(this.deps.events, (event) => {
      if (event.type === "clearErrors") {
        this.closeMessagesOfEarlierAccount();
        return;
      }

      if (event.type === "showError" && event.errorCategory === "red") {
        this.showError(event);
      }
    });

    this.currentInputs.onListening?.(this.signal);
    this.addKeyboardListeners();
  }

  private showError({
    message,
    staysAfterAccountChange,
  }: Omit<ShownError, "id">): void {
    const trimmedMessage = message.trim();
    if (
      !trimmedMessage ||
      this.state.errors.some((error) => error.message === trimmedMessage)
    ) {
      return;
    }
    const id = Date.now().toString() + Math.random();
    this.setState({
      errors: [
        ...this.state.errors,
        { id, message: trimmedMessage, staysAfterAccountChange },
      ],
    });
    toastManager.add({
      id,
      type: "error",
      title: capToastMessage(trimmedMessage),
      actionProps: {
        children: "Chat with Support",
        onClick: () => void this.openHelpDesk(),
      },
      onClose: () => this.forgetError(id),
    });
  }

  /** Also closes the messages that other parts of the page opened. */
  private closeMessagesOfEarlierAccount(): void {
    const kept = this.state.errors.filter(
      (error) => error.staysAfterAccountChange,
    );
    toastManager.close();
    this.setState({ errors: [] });
    for (const error of kept) this.showError(error);
  }

  private forgetError = (id: string) => {
    this.setState({
      errors: this.state.errors.filter((error) => error.id !== id),
    });
  };

  removeAllErrors = () => {
    for (const error of this.state.errors) toastManager.close(error.id);
    this.setState({ errors: [] });
  };

  openHelpDesk = async () => {
    if (this.currentInputs.onOpenHelpDesk) {
      this.currentInputs.onOpenHelpDesk();
      return;
    }
    await this.executeTask("openHelpDesk", () => this.openHelpDeskEffect());
  };

  private openHelpDeskEffect(): Effect.Effect<void, unknown> {
    const { signal } = this;
    return Effect.gen({ self: this }, function* () {
      const startUser = this.currentInputs.readUser();
      let jwtToken = startUser?.featurebaseJwtToken;
      if (!hasFeaturebaseJwtToken(jwtToken)) {
        const user = yield* Effect.tryPromise({
          try: () => this.deps.bgModules.auth.refreshCurrentUser(false),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        const currentUser = this.currentInputs.readUser();
        // The token signs its owner in to the help desk, so never use the one
        // of an account that is no longer current.
        if (
          (startUser && currentUser?.id !== startUser.id) ||
          (user && currentUser && user.id !== currentUser.id)
        ) {
          return;
        }
        jwtToken = user?.featurebaseJwtToken;
      }
      yield* Effect.try({
        try: () => window.open(getFeaturebaseHelpUrl({ jwtToken })),
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context: "error-box:open-help-desk", errorClass: "red" },
          });
          this.deps.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: "Could not open support. Please try again.",
          });
        }),
      ),
    );
  }

  private handleKeyDown = (event: KeyboardEvent) => {
    if (this.state.errors.length === 0) return;
    if (event.key === "Escape") {
      // This Escape is for the messages, not for a dialog behind them.
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key !== "Enter") {
      return;
    }
    this.removeAllErrors();
  };

  private addKeyboardListeners() {
    if (this.keyboardListenerCleanup) {
      return;
    }

    document.addEventListener("keydown", this.handleKeyDown, {
      capture: true,
      signal: this.signal,
    });
    this.keyboardListenerCleanup = () => {
      document.removeEventListener("keydown", this.handleKeyDown, true);
      this.keyboardListenerCleanup = null;
    };
    this.registerCleanup(this.keyboardListenerCleanup);
  }
}
