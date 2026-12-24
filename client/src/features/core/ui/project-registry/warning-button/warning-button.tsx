import type * as React from "react";
import { Button, type ButtonProps } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";

/**
 * A Button on the warning color, for an optional step that a page points out,
 * such as an upgrade. It is a project part because the coss Button is generated
 * and has no warning variant. The label stays black in both themes, because the
 * warning color is the same amber in both.
 */
export function WarningButton({
  className,
  ...props
}: Omit<ButtonProps, "variant">): React.ReactElement {
  return (
    <Button
      variant="ghost"
      className={cn(
        "bg-warning text-black hover:bg-warning/90 data-pressed:bg-warning/80",
        className,
      )}
      {...props}
    />
  );
}
