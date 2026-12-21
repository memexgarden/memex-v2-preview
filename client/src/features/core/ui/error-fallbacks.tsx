import { Alert, AlertAction, AlertDescription } from "./coss/alert.js";
import { CircleXIcon } from "lucide-react";
import { Button } from "./coss/button.js";
import type { ErrorFallbackProps } from "./error-boundary.js";

export function PageErrorFallback({ reset }: ErrorFallbackProps) {
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1>This page failed to load</h1>
        </div>
      </header>
      <Alert variant="error">
        <CircleXIcon aria-hidden="true" />
        <AlertDescription>
          An unexpected error occurred on this page.
        </AlertDescription>
        <AlertAction>
          <Button variant="outline" onClick={reset}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    </>
  );
}

export function AppErrorFallback({ reset }: ErrorFallbackProps) {
  return (
    <main className="ui-page-content">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1>Something went wrong</h1>
        </div>
      </header>
      <Alert variant="error">
        <CircleXIcon aria-hidden="true" />
        <AlertDescription>An unexpected error occurred.</AlertDescription>
        <AlertAction>
          <Button variant="outline" onClick={reset}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    </main>
  );
}
