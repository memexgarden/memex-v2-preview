import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import {
  getMemexHandleProfileEditIssue,
  type MemexHandleProfileEditIssue,
  type MemexHandleValidationResult,
} from "@/features/core/utils/memex-handle-profile-edit";

export type { MemexHandleValidationResult } from "@/features/core/utils/memex-handle-profile-edit";

export interface MemexHandleFieldLogicState {
  issue: MemexHandleProfileEditIssue | null;
  availabilityState: TaskState;
  availabilityMessage: string | null;
}

export interface MemexHandleFieldLogicDependencies {
  value: string;
  required?: boolean;
  isLifetimePlan: boolean;
  currentUserId?: string | null;
  currentMemexHandle?: string | null;
  availabilityCheckDelayMs?: number;
  checkAvailability?: (params: {
    handle: string;
    currentUserId?: string | null;
  }) => Promise<boolean>;
  onChange: (value: string) => void;
  onValidationChange?: (result: MemexHandleValidationResult) => void;
}

const DEFAULT_AVAILABILITY_CHECK_DELAY_MS = 250;

function isSameHandle(
  handle: string,
  currentMemexHandle?: string | null,
): boolean {
  return (
    handle.trim().toLowerCase() ===
    (currentMemexHandle?.trim().toLowerCase() ?? "")
  );
}

export class MemexHandleFieldLogic extends Logic<
  Record<never, never> & {
    initialInputs: MemexHandleFieldLogicDependencies;
  },
  MemexHandleFieldLogicState
> {
  private readonly availabilityRequest = new LatestRequest(() => this.signal);
  private isReady = false;

  constructor(
    deps: Record<never, never> & {
      initialInputs: MemexHandleFieldLogicDependencies;
    },
  ) {
    super({
      deps,
      initialState: {
        issue: null,
        availabilityState: "pristine",
        availabilityMessage: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.isReady = true;
    this.validateHandle(this.currentInputs.value);
  }

  protected onInputsChange(previous: MemexHandleFieldLogicDependencies): void {
    if (!this.isReady) return;
    const newDeps = this.currentInputs;
    const shouldValidate =
      previous.value !== newDeps.value ||
      previous.required !== newDeps.required ||
      previous.isLifetimePlan !== newDeps.isLifetimePlan ||
      previous.currentUserId !== newDeps.currentUserId ||
      previous.currentMemexHandle !== newDeps.currentMemexHandle ||
      previous.availabilityCheckDelayMs !== newDeps.availabilityCheckDelayMs;

    if (shouldValidate) {
      this.validateHandle(newDeps.value);
    }
  }

  setHandle = (value: string) => {
    this.currentInputs.onChange(value);
    this.validateHandle(value);
  };

  private emitValidation(result: MemexHandleValidationResult) {
    this.currentInputs.onValidationChange?.(result);
  }

  private validateHandle(value: string) {
    const handle = value.trim();
    const issue = getMemexHandleProfileEditIssue({
      handle,
      required: this.currentInputs.required,
      isLifetimePlan: this.currentInputs.isLifetimePlan,
    });
    this.availabilityRequest.cancel();

    if (!handle) {
      this.setState({
        issue: null,
        availabilityState: "pristine",
        availabilityMessage: null,
      });
      this.emitValidation({
        isValid: this.currentInputs.required !== true,
        message: null,
        issueKind: this.currentInputs.required === true ? "blocked" : null,
        availabilityState: "pristine",
      });
      return;
    }

    if (issue) {
      this.setState({
        issue,
        availabilityState: "pristine",
        availabilityMessage: null,
      });
      this.emitValidation({
        isValid: false,
        message: issue.message,
        issueKind: issue.kind,
        availabilityState: "pristine",
      });
      return;
    }

    if (isSameHandle(handle, this.currentInputs.currentMemexHandle)) {
      this.setState({
        issue: null,
        availabilityState: "success",
        availabilityMessage: null,
      });
      this.emitValidation({
        isValid: true,
        message: null,
        issueKind: null,
        availabilityState: "success",
      });
      return;
    }

    const { checkAvailability } = this.currentInputs;
    if (!checkAvailability) {
      this.showAvailable();
      return;
    }

    this.setState({
      issue: null,
      availabilityState: "running",
      availabilityMessage: "Checking availability...",
    });
    this.emitValidation({
      isValid: false,
      message: "Checking availability...",
      issueKind: null,
      availabilityState: "running",
    });

    void runTask({
      name: "checkAvailability",
      deps: this.deps,
      signal: this.availabilityRequest.start(),
      task: () => this.checkAvailabilityEffect(handle, checkAvailability),
    });
  }

  private checkAvailabilityEffect(
    handle: string,
    checkAvailability: NonNullable<
      MemexHandleFieldLogicDependencies["checkAvailability"]
    >,
  ): Effect.Effect<void> {
    return Effect.sleep(
      this.currentInputs.availabilityCheckDelayMs ??
        DEFAULT_AVAILABILITY_CHECK_DELAY_MS,
    ).pipe(
      Effect.andThen(
        Effect.tryPromise({
          try: () =>
            checkAvailability({
              handle,
              currentUserId: this.currentInputs.currentUserId,
            }),
          catch: (error) => error,
        }),
      ),
      Effect.match({
        onSuccess: (isAvailable) =>
          isAvailable
            ? this.showAvailable()
            : this.showUnavailable("This handle is already taken.", "taken"),
        onFailure: () =>
          this.showUnavailable(
            "Could not verify handle availability.",
            "checkError",
          ),
      }),
    );
  }

  private showAvailable(): void {
    this.setState({
      issue: null,
      availabilityState: "success",
      availabilityMessage: "Handle is available.",
    });
    this.emitValidation({
      isValid: true,
      message: null,
      issueKind: null,
      availabilityState: "success",
    });
  }

  private showUnavailable(
    message: string,
    issueKind: MemexHandleValidationResult["issueKind"],
  ): void {
    this.setState({
      availabilityState: "error",
      availabilityMessage: message,
    });
    this.emitValidation({
      isValid: false,
      message,
      issueKind,
      availabilityState: "error",
    });
  }
}
