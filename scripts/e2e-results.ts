interface ReportError {
  code: string;
  phase?: string | undefined;
  source?: { file: string; line: number } | undefined;
}

interface OutcomeReport {
  errors: readonly unknown[];
  results: readonly {
    selected: boolean;
    status: string;
    attempts: readonly {
      error?: ReportError | undefined;
      secondaryErrors: readonly ReportError[];
      steps: readonly {
        kind: string;
        status: string;
        phase?: string | undefined;
        source?: { file: string; line: number } | undefined;
      }[];
    }[];
  }[];
}

export function classifyReport(report: OutcomeReport) {
  if (report.errors.length > 0) {
    return "infrastructure-failure";
  }
  const selected = report.results.filter((result) => result.selected);
  if (selected.length === 0) {
    return "empty-selection";
  }
  const errors = selected.flatMap((result) =>
    result.attempts.flatMap((attempt) =>
      attempt.error
        ? [attempt.error, ...attempt.secondaryErrors]
        : attempt.secondaryErrors,
    ),
  );
  if (
    selected.every((result) => result.status === "passed") &&
    selected.every((result) => result.attempts.length > 0) &&
    selected.every((result) =>
      result.attempts.some((attempt) =>
        attempt.steps.some(
          (step) =>
            step.kind === "assertion" &&
            step.status === "passed" &&
            !step.phase,
        ),
      ),
    ) &&
    errors.length === 0
  ) {
    return "passed";
  }
  if (
    errors.length > 0 &&
    errors.every(
      (error) => error.code === "ASSERTION_FAILED" && error.phase === "body",
    ) &&
    selected.every(
      (result) => result.status === "passed" || result.status === "failed",
    )
  ) {
    return "assertion-failure";
  }
  return "execution-failure";
}

export function assertionFailedAt(
  report: OutcomeReport,
  file: string,
  line: number,
) {
  return (
    classifyReport(report) === "assertion-failure" &&
    report.results.some(
      (result) =>
        result.selected &&
        result.attempts.some(
          (attempt) =>
            attempt.error?.code === "ASSERTION_FAILED" &&
            attempt.error.source?.file === file &&
            attempt.error.source.line === line,
        ),
    )
  );
}

export function assertionPassedAt(
  report: OutcomeReport,
  file: string,
  line: number,
) {
  return (
    classifyReport(report) === "passed" &&
    report.results.some(
      (result) =>
        result.selected &&
        result.attempts.some((attempt) =>
          attempt.steps.some(
            (step) =>
              step.kind === "assertion" &&
              step.status === "passed" &&
              !step.phase &&
              step.source?.file === file &&
              step.source.line === line,
          ),
        ),
    )
  );
}
