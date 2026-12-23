import { KeyDisplay } from "@/features/core/ui/components/key-display";

export const DeleteHighlightTooltipContent = () => (
  <div className={"flex flex-col gap-1"}>
    <div className={"flex items-center gap-2 whitespace-nowrap"}>
      <KeyDisplay keys={["cmd", "z"]} />
      <span>to undo last</span>
    </div>
    <div className={"flex items-center gap-2 whitespace-nowrap"}>
      <KeyDisplay keys={["Backspace"]} />
      <span>to delete this one</span>
    </div>
  </div>
);
