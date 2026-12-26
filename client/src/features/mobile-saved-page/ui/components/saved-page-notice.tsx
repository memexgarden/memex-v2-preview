import type { ReactNode } from "react";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";

/** A message of the saved screen with its action on the same line. */
export function SavedPageNotice({
  variant,
  className,
  actionLabel,
  onAction,
  children,
}: {
  variant: "error" | "info";
  className?: string;
  actionLabel: string;
  onAction: () => void;
  children: ReactNode;
}) {
  return (
    <Alert variant={variant} className={cn("items-center", className)}>
      <AlertDescription className="wrap-anywhere">{children}</AlertDescription>
      <AlertAction className="max-sm:mt-0">
        <Button variant="outline" size="lg" onClick={onAction}>
          {actionLabel}
        </Button>
      </AlertAction>
    </Alert>
  );
}
