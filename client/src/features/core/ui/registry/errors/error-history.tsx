import { flushSync } from "react-dom";
import { ChevronDownIcon, CircleCheckIcon } from "lucide-react";
import type { TrackedErrorView } from "./types.js";
import { isOpenError } from "./types.js";
import { useLogic } from "../../../logic/use-logic.js";
import { Badge } from "../../coss/badge.js";
import { Button } from "../../coss/button.js";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "../../coss/collapsible.js";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../coss/empty.js";
import { Frame, FramePanel } from "../../coss/frame.js";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../coss/select.js";
import { retryLabel } from "./types.js";
import { ErrorHistoryLogic, visibleErrors } from "./error-history-logic.js";

const DEPS = { storage: {}, services: {}, api: {} };
const LEVELS = [
  { value: "all", label: "All levels" },
  { value: "info", label: "Info" },
  { value: "warning", label: "Warning" },
  { value: "error", label: "Error" },
] as const;
const STATES = [
  { value: "all", label: "All states" },
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
] as const;
const TIMES = [
  { value: "all", label: "All time" },
  { value: "day", label: "Last 24 hours" },
  { value: "week", label: "Last 7 days" },
] as const;
const LEVEL_LABELS = { info: "Info", warning: "Warning", error: "Error" };
const LEVEL_VARIANTS = {
  info: "success",
  warning: "warning",
  error: "destructive",
} as const;

interface ErrorHistoryProps {
  errors: readonly TrackedErrorView[];
  emptyState?: "default" | "compact";
  retryKeys?: readonly string[];
  busy?: boolean;
  busyKey?: string | null;
  onDismiss?: (id: string) => void | Promise<void>;
  onRetry?: (key: string) => void;
}

export function ErrorHistory({
  errors,
  emptyState = "default",
  retryKeys = [],
  busy = false,
  busyKey = null,
  onDismiss,
  onRetry,
}: ErrorHistoryProps) {
  const { logic, state } = useLogic({
    LogicClass: ErrorHistoryLogic,
    deps: DEPS,
  });
  const visible = visibleErrors({ errors, filters: state });
  return (
    <div data-error-history className="flex min-w-0 flex-col gap-4">
      <output
        className="sr-only"
        aria-label="Dismissal status"
        aria-live="polite"
        aria-atomic="true"
      >
        {state.dismissedTitle && (
          <span
            key={state.dismissalNumber}
          >{`Dismissed ${state.dismissedTitle}`}</span>
        )}
      </output>
      {(errors.length > 0 || emptyState !== "compact") && (
        <fieldset
          className="grid gap-2 sm:grid-cols-3"
          aria-label="Error filters"
        >
          <Select
            items={LEVELS}
            value={state.level}
            onValueChange={(value) => {
              if (value) {
                logic.setLevel(value);
              }
            }}
          >
            <SelectTrigger aria-label="Error level">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {LEVELS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Select
            items={STATES}
            value={state.status}
            onValueChange={(value) => {
              if (value) {
                logic.setStatus(value);
              }
            }}
          >
            <SelectTrigger aria-label="Error state">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {STATES.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Select
            items={TIMES}
            value={state.time}
            onValueChange={(value) => {
              if (value) {
                logic.setTime(value);
              }
            }}
          >
            <SelectTrigger aria-label="Error time">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {TIMES.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </fieldset>
      )}
      {visible.length === 0 && emptyState === "compact" ? (
        <p
          data-slot="empty-title"
          tabIndex={-1}
          className="text-sm text-muted-foreground"
        >
          {errors.length === 0 ? "No errors" : "No errors match these filters"}
        </p>
      ) : (
        <Frame>
          <FramePanel>
            {visible.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CircleCheckIcon aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle tabIndex={-1}>
                    {errors.length === 0
                      ? "No errors"
                      : "No errors match these filters"}
                  </EmptyTitle>
                  <EmptyDescription>
                    {errors.length === 0
                      ? "Errors that occur show here."
                      : "Change a filter to see other errors."}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul
                className="flex min-w-0 flex-col gap-4"
                aria-label="Tracked errors"
              >
                {visible.map((error) => (
                  <li
                    key={error.renderId ?? error.id}
                    className="flex min-w-0 flex-col gap-3 border-b pb-4 last:border-0 last:pb-0"
                    aria-label={error.title}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
                        {error.title}
                      </h3>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={LEVEL_VARIANTS[error.level]}>
                          {LEVEL_LABELS[error.level]}
                        </Badge>
                        <Badge variant="outline">
                          {error.dismissedAt
                            ? "Dismissed"
                            : error.resolvedAt
                              ? "Resolved"
                              : "Open"}
                        </Badge>
                      </div>
                    </div>
                    <p className="text-sm whitespace-pre-wrap wrap-anywhere">
                      {error.message}
                    </p>
                    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <div>
                        <dt className="inline">Count: </dt>
                        <dd className="inline">{error.count}</dd>
                      </div>
                      <div>
                        <dt className="inline">First seen: </dt>
                        <dd className="inline">
                          <time dateTime={error.firstSeenAt}>
                            {new Date(error.firstSeenAt).toLocaleString()}
                          </time>
                        </dd>
                      </div>
                      <div>
                        <dt className="inline">Last seen: </dt>
                        <dd className="inline">
                          <time dateTime={error.lastSeenAt}>
                            {new Date(error.lastSeenAt).toLocaleString()}
                          </time>
                        </dd>
                      </div>
                      <div>
                        <dt className="inline">Source: </dt>
                        <dd className="inline">{error.source}</dd>
                      </div>
                      {error.path && (
                        <div className="min-w-0 wrap-anywhere">
                          <dt className="inline">Path: </dt>
                          <dd className="inline">{error.path}</dd>
                        </div>
                      )}
                    </dl>
                    <Collapsible>
                      <div className="flex flex-wrap gap-2">
                        <CollapsibleTrigger
                          render={<Button size="sm" variant="ghost" />}
                        >
                          <ChevronDownIcon
                            aria-hidden="true"
                            className="transition-transform in-data-panel-open:rotate-180"
                          />{" "}
                          Debug details
                        </CollapsibleTrigger>
                        <div className="flex gap-2">
                          {isOpenError(error) &&
                            onRetry &&
                            retryKeys.includes(error.key) && (
                              <Button
                                size="sm"
                                variant="outline"
                                loading={busyKey === error.key}
                                disabled={busy}
                                aria-label={`${retryLabel(error.key)} ${error.title}`}
                                onClick={() => onRetry(error.key)}
                              >
                                {retryLabel(error.key)}
                              </Button>
                            )}
                          {isOpenError(error) && onDismiss && (
                            <Button
                              size="sm"
                              variant="ghost"
                              data-dismiss-error={error.renderId ?? error.id}
                              aria-label={`Dismiss ${error.title}`}
                              // oxlint-disable-next-line stack/render-handler-logic -- The handler moves the focus in the DOM, which a Logic does not see.
                              onClick={(event) => {
                                const button = event.currentTarget;
                                const ownerDocument = button.ownerDocument;
                                const root = button.closest(
                                  "[data-error-history]",
                                );
                                const buttons = [
                                  ...(root?.querySelectorAll<HTMLButtonElement>(
                                    "button[data-dismiss-error]",
                                  ) ?? []),
                                ];
                                const index = buttons.indexOf(button);
                                const target =
                                  buttons[index + 1] ?? buttons[index - 1];
                                let focusTarget: HTMLElement | null = null;
                                let focusMoved = false;
                                const noteFocus = (focusEvent: FocusEvent) => {
                                  if (
                                    focusEvent.target !== focusTarget &&
                                    focusEvent.target !== ownerDocument.body &&
                                    focusEvent.target !==
                                      root?.closest('[role="dialog"]')
                                  ) {
                                    focusMoved = true;
                                  }
                                };
                                ownerDocument.addEventListener(
                                  "focusin",
                                  noteFocus,
                                );
                                let dismissal: void | Promise<void> = undefined;
                                flushSync(() => {
                                  dismissal = onDismiss(error.id);
                                  logic.announceDismissal(error.title);
                                });
                                void Promise.resolve(dismissal).then(() => {
                                  requestAnimationFrame(() =>
                                    requestAnimationFrame(() => {
                                      ownerDocument.removeEventListener(
                                        "focusin",
                                        noteFocus,
                                      );
                                      const restored =
                                        root?.querySelector<HTMLButtonElement>(
                                          `button[data-dismiss-error="${CSS.escape(error.renderId ?? error.id)}"]`,
                                        );
                                      if (restored) {
                                        logic.announceDismissal("");
                                        // The sheet takes focus when the empty title leaves the DOM.
                                        if (
                                          !focusMoved &&
                                          focusTarget &&
                                          !focusTarget.isConnected &&
                                          ownerDocument.activeElement ===
                                            root?.closest('[role="dialog"]')
                                        ) {
                                          focusTarget =
                                            ownerDocument.activeElement as HTMLElement;
                                        }
                                        if (
                                          ownerDocument.activeElement ===
                                            focusTarget ||
                                          ownerDocument.activeElement ===
                                            ownerDocument.body
                                        ) {
                                          restored.focus();
                                        }
                                      }
                                    }),
                                  );
                                });
                                // The sheet restores focus in the first frame after a control leaves.
                                requestAnimationFrame(() =>
                                  requestAnimationFrame(() => {
                                    if (button.isConnected) {
                                      return;
                                    }
                                    if (target?.isConnected) {
                                      focusTarget = target;
                                      focusMoved = false;
                                      target.focus();
                                    } else {
                                      const fallback =
                                        root?.querySelector<HTMLElement>(
                                          '[data-slot="empty-title"]',
                                        ) ??
                                        root?.querySelector<HTMLElement>(
                                          "li button",
                                        );
                                      focusTarget = fallback ?? null;
                                      focusMoved = false;
                                      fallback?.focus();
                                    }
                                  }),
                                );
                              }}
                            >
                              Dismiss
                            </Button>
                          )}
                        </div>
                      </div>
                      <CollapsiblePanel>
                        <dl
                          className="mt-3 flex min-w-0 flex-col gap-2 rounded-lg bg-muted p-3 text-xs"
                          aria-label={`Debug details for ${error.title}`}
                        >
                          {Object.entries({
                            key: error.key,
                            ...error.details,
                          }).map(([key, value]) => (
                            <div key={key} className="min-w-0">
                              <dt className="font-medium">{key}</dt>
                              <dd className="wrap-anywhere">
                                {typeof value === "string" &&
                                value.includes("\n") ? (
                                  <pre className="font-mono whitespace-pre-wrap wrap-anywhere">
                                    {value}
                                  </pre>
                                ) : typeof value === "string" ? (
                                  value
                                ) : (
                                  JSON.stringify(value)
                                )}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </CollapsiblePanel>
                    </Collapsible>
                  </li>
                ))}
              </ul>
            )}
          </FramePanel>
        </Frame>
      )}
    </div>
  );
}
