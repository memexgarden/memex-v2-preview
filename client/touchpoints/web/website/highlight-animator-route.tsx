import type { FC } from "react";
import { createHighlightAnimatorServices } from "@/features/core/live/create-highlight-animator-services";
import { HighlightAnimatorTool } from "@/features/highlight-animator/ui";
import { HighlightColorPicker } from "@/features/in-page-ui/ui/highlighting-tooltip/highlight-color-picker";

const services = createHighlightAnimatorServices();

export const HighlightAnimatorRoute: FC = () => (
  <HighlightAnimatorTool
    services={services}
    ColorPicker={HighlightColorPicker}
  />
);
