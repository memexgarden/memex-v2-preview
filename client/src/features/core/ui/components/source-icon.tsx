import { cn } from "@/features/core/ui/coss/lib/utils";
import Icon, { type IconProps } from "./icon";
import type { IconSource } from "@/features/icons/types";

export type SourceIconProps = Omit<IconProps, "icon" | "filePath"> & {
  icon: IconSource;
  /**
   * Fills an interface icon with the text colour, or with a light tint of it;
   * brand logos ignore it.
   */
  filled?: boolean | "tinted";
};

/**
 * Renders an icon from data that holds either an interface icon or a brand
 * logo key, for lists that mix both.
 */
export function SourceIcon({
  icon: Glyph,
  size,
  originalImage,
  className,
  filled,
}: SourceIconProps) {
  if (typeof Glyph === "string") {
    return (
      <Icon
        icon={Glyph}
        size={size}
        originalImage={originalImage}
        className={className}
      />
    );
  }
  return (
    <Glyph
      size={size}
      className={cn(
        "shrink-0",
        className,
        filled === "tinted" && "fill-current/30",
      )}
      fill={filled ? "currentColor" : "none"}
    />
  );
}
