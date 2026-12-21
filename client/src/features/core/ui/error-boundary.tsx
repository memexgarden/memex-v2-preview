import { Component, type ComponentType, type ReactNode } from "react";
import type { ErrorCaptureServiceInterface } from "../services/types.js";

export interface ErrorFallbackProps {
  /** Render the failed children again from a new start. */
  reset: () => void;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  Fallback: ComponentType<ErrorFallbackProps>;
  /** The children render again when this value changes, such as on navigation. */
  resetKey?: unknown;
  capture?: Pick<
    ErrorCaptureServiceInterface,
    "capture" | "resolve" | "forgetRetry"
  >;
  beforeReset?: () => Promise<void>;
  errorKey?: string;
  path?: string;
}

interface ErrorBoundaryState {
  failed: boolean;
  resetKey: unknown;
}

/**
 * Keeps a rendering error in one part of the page from blanking all of it.
 * React needs a class for this.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = {
    failed: false,
    resetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): ErrorBoundaryState | null {
    return Object.is(props.resetKey, state.resetKey)
      ? null
      : { failed: false, resetKey: props.resetKey };
  }

  private readonly reset = async (): Promise<void> => {
    await this.props.beforeReset?.();
    await new Promise<void>((resolve) => {
      this.setState({ failed: false }, resolve);
    });
  };

  override componentDidUpdate(
    previousProps: ErrorBoundaryProps,
    previousState: ErrorBoundaryState,
  ): void {
    if (!Object.is(previousProps.resetKey, this.props.resetKey)) {
      // The user left a failed part. Its retry is gone, so the data that made
      // it fail must go too, before the user comes back.
      if (previousState.failed) {
        void this.props.beforeReset?.();
      }
      void previousProps.capture?.forgetRetry(
        previousProps.errorKey ?? "render:app",
      );
    } else if (!this.state.failed && previousState.failed) {
      void this.props.capture?.resolve(this.props.errorKey ?? "render:app");
    }
  }

  override componentWillUnmount(): void {
    void this.props.capture?.forgetRetry(this.props.errorKey ?? "render:app");
  }

  override componentDidCatch(
    error: Error,
    info: { componentStack?: string | null },
  ): void {
    void this.props.capture?.capture({
      level: "error",
      key: this.props.errorKey ?? "render:app",
      title: "A page could not render",
      message:
        "Open the page again. If the problem continues, reload the page.",
      source: "frontend",
      path: this.props.path ?? null,
      details: {
        message: error.message,
        stack: error.stack ?? null,
        componentStack: info.componentStack ?? null,
      },
      retry: this.reset,
    });
  }

  override render(): ReactNode {
    const { Fallback, children } = this.props;
    return this.state.failed ? <Fallback reset={this.reset} /> : children;
  }
}
