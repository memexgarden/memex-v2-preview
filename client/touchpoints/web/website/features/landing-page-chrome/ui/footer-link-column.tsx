import type { AnchorHTMLAttributes, FC, ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Badge } from "@/features/core/ui/coss/badge";

export const FooterLinkColumn: FC<{
  title: string;
  className?: string;
  children: ReactNode;
}> = ({ title, className, children }) => (
  <div className={cn("flex flex-col gap-4", className)}>
    <h2 className="font-heading text-3xl sm:text-5xl">{title}</h2>
    <nav aria-label={title} className="flex flex-col items-start gap-3">
      {children}
    </nav>
  </div>
);
export const FooterLink: FC<AnchorHTMLAttributes<HTMLAnchorElement>> = ({
  children,
  ...props
}) => (
  <a
    {...props}
    className="font-medium text-sm underline-offset-4 hover:underline"
  >
    {children}
  </a>
);
export const FooterSoonItem: FC<{ children: ReactNode }> = ({ children }) => (
  <span
    aria-disabled="true"
    className="inline-flex items-center gap-2 font-medium text-muted-foreground text-sm"
  >
    {children}
    <Badge variant="outline" size="sm">
      soon
    </Badge>
  </span>
);
