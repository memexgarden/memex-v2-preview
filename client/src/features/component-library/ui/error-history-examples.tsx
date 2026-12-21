import {
  Frame,
  FrameHeader,
  FrameTitle,
  FramePanel,
} from "../../core/ui/coss/frame.js";
import type { TrackedErrorView } from "../../core/ui/registry/errors/types.js";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { ErrorHistory } from "../../core/ui/registry/errors/error-history.js";

const SEEN_AT = new Date().toISOString();
const EXAMPLE_ERRORS: TrackedErrorView[] = [
  {
    id: "example-info",
    key: "sync:notice",
    level: "info",
    title: "A newer copy is available",
    message: "Reload the list to see the latest changes.",
    source: "frontend",
    path: "/notes",
    count: 1,
    firstSeenAt: SEEN_AT,
    lastSeenAt: SEEN_AT,
    resolvedAt: null,
    dismissedAt: null,
    details: { requestId: "example-100" },
  },
  {
    id: "example-warning",
    key: "sync:slow",
    level: "warning",
    title: "The connection is slow",
    message: "The server has not saved the latest change yet.",
    source: "frontend",
    path: "/notes",
    count: 3,
    firstSeenAt: SEEN_AT,
    lastSeenAt: SEEN_AT,
    resolvedAt: null,
    dismissedAt: null,
    details: { status: 503, requestId: "example-101" },
  },
  {
    id: "example-error",
    key: "notes:load",
    level: "error",
    title: "Notes could not load",
    message: "The server did not complete the request. Try again.",
    source: "backend",
    path: "/notes",
    count: 2,
    firstSeenAt: SEEN_AT,
    lastSeenAt: SEEN_AT,
    resolvedAt: null,
    dismissedAt: null,
    details: {
      status: 500,
      requestId: "example-102",
      stack: "Error: The request did not complete\n  at loadNotes (example)",
    },
  },
];

export function ErrorHistoryExamples() {
  return (
    <section aria-label="Error history">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Error history</h2>
          </CardTitle>
          <CardDescription>
            Example records only. Filter by level, state, or time, then open the
            debug details.
          </CardDescription>
        </CardHeader>
        <CardPanel className="grid gap-4">
          <ErrorHistory errors={EXAMPLE_ERRORS} />
          <section aria-label="Compact error history">
            <Frame>
              <FrameHeader>
                <FrameTitle>Compact error history</FrameTitle>
              </FrameHeader>
              <FramePanel>
                <ErrorHistory errors={[]} emptyState="compact" />
              </FramePanel>
            </Frame>
          </section>
        </CardPanel>
      </Card>
    </section>
  );
}
