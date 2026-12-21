import type { ErrorReport } from "@app/common/features/core/errors/types";
import type {
  EventListener,
  Unsubscribe,
} from "@app/common/features/core/events/event-emitter";

export interface ErrorCapture extends ErrorReport {
  retry?: (() => void | Promise<unknown>) | undefined;
}

export type ErrorCaptureEvent =
  | { type: "capture"; report: ErrorCapture }
  | { type: "resolve"; key: string }
  | { type: "forgetRetry"; key: string };

export interface ErrorCaptureServiceInterface {
  capture(report: ErrorCapture): Promise<void>;
  resolve(key: string): Promise<void>;
  forgetRetry(key: string): Promise<void>;
  listen(listener: EventListener<ErrorCaptureEvent>): Unsubscribe;
}
