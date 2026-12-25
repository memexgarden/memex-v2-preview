import type { ReactNode } from "react";
import { Button } from "../../coss/button.js";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../coss/empty.js";
import { cn } from "../../coss/lib/utils.js";

export interface MessagePanelAction {
  label: ReactNode;
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
}

export interface MessagePanelProps {
  /** An icon element, shown on the stacked-cards tile above the title. */
  icon?: ReactNode;
  title: ReactNode;
  /** Wraps anywhere, so long words such as error identifiers stay inside. */
  subtitle?: ReactNode;
  primaryAction?: MessagePanelAction;
  secondaryAction?: MessagePanelAction;
  /** Extra content under the buttons, such as an inline error notice. */
  children?: ReactNode;
  /** `compact` uses less padding, for side panels, lists and small surfaces. */
  size?: "default" | "compact";
  className?: string;
}

function ActionButton({
  action: { label, onClick, loading, disabled },
  variant,
}: {
  action: MessagePanelAction;
  variant?: "outline";
}) {
  return (
    <Button
      variant={variant}
      loading={loading}
      disabled={disabled}
      onClick={loading ? undefined : onClick}
      // A disabled button loses the focus, so a loading one only drops its click.
      render={
        loading && !disabled ? (
          <button type="button" disabled={false} />
        ) : undefined
      }
    >
      {label}
    </Button>
  );
}

/** A composite of the coss Empty parts and Button (see docs/agents/decisions.md), so message panels look the same everywhere. */
export function MessagePanel({
  icon,
  title,
  subtitle,
  primaryAction,
  secondaryAction,
  children,
  size = "default",
  className,
}: MessagePanelProps) {
  const hasActions = primaryAction != null || secondaryAction != null;
  return (
    <Empty
      data-size={size}
      className={cn(size === "compact" && "gap-4 py-6 md:py-6", className)}
    >
      <EmptyHeader>
        {icon != null ? <EmptyMedia variant="icon">{icon}</EmptyMedia> : null}
        <EmptyTitle>{title}</EmptyTitle>
        {subtitle != null ? (
          <EmptyDescription className="wrap-anywhere">
            {subtitle}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {hasActions || children != null ? (
        <EmptyContent>
          {hasActions ? (
            <div className="flex flex-wrap justify-center gap-2">
              {primaryAction != null ? (
                <ActionButton action={primaryAction} />
              ) : null}
              {secondaryAction != null ? (
                <ActionButton action={secondaryAction} variant="outline" />
              ) : null}
            </div>
          ) : null}
          {children}
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
