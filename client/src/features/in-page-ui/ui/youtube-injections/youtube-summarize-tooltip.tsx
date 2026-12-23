import { KeyDisplay } from "@/features/core/ui/components/key-display";
import type { ReactNode } from "react";

export const YoutubeSummarizeTooltip = ({
  summarizeScopeTooltip,
}: {
  summarizeScopeTooltip: ReactNode;
}) => (
  <>
    {summarizeScopeTooltip}
    <div className={"inline-flex items-center justify-center gap-1.5 mt-1"}>
      <span>+</span>
      <KeyDisplay keys={["Shift"]} />
      <span>to adjust prompt</span>
    </div>
  </>
);
