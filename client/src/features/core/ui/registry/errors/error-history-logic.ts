import { Logic } from "@app/common/features/core/logic/logic";
import type { ErrorLevel } from "@app/common/features/core/errors/types";
import type { FrontendLogicProps } from "../../../logic/types.js";
import type { TrackedErrorView } from "./types.js";

type ErrorStateFilter = "all" | "open" | "resolved" | "dismissed";
type ErrorTimeFilter = "all" | "day" | "week";

interface ErrorHistoryState {
  dismissedTitle: string;
  dismissalNumber: number;
  level: ErrorLevel | "all";
  status: ErrorStateFilter;
  time: ErrorTimeFilter;
}

export class ErrorHistoryLogic extends Logic<
  FrontendLogicProps,
  ErrorHistoryState
> {
  constructor(deps: FrontendLogicProps) {
    super({
      deps,
      initialState: {
        dismissedTitle: "",
        dismissalNumber: 0,
        level: "all",
        status: "open",
        time: "all",
      },
    });
  }

  announceDismissal(title: string): void {
    this.setState({
      dismissedTitle: title,
      dismissalNumber: this.state.dismissalNumber + 1,
    });
  }

  setLevel(level: ErrorHistoryState["level"]): void {
    this.setState({ level });
  }

  setStatus(status: ErrorStateFilter): void {
    this.setState({ status });
  }

  setTime(time: ErrorTimeFilter): void {
    this.setState({ time });
  }
}

/**
 * A plain function of the filters, not a Logic method: React Compiler keeps
 * the result of a Logic method that runs during render while the Logic object
 * stays the same, so the list would not follow a new filter.
 */
export function visibleErrors({
  errors,
  filters,
  now = Date.now(),
}: {
  errors: readonly TrackedErrorView[];
  filters: Pick<ErrorHistoryState, "level" | "status" | "time">;
  now?: number;
}): TrackedErrorView[] {
  const { level, status, time } = filters;
  const oldest =
    time === "all" ? -Infinity : now - (time === "day" ? 1 : 7) * 86_400_000;
  return errors.filter(
    (error) =>
      (level === "all" || error.level === level) &&
      (status === "all" ||
        (status === "dismissed"
          ? error.dismissedAt !== null
          : status === "resolved"
            ? error.resolvedAt !== null
            : error.resolvedAt === null && error.dismissedAt === null)) &&
      Date.parse(error.lastSeenAt) >= oldest,
  );
}
