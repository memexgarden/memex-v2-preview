import { Skeleton } from "@/features/core/ui/coss/skeleton";
import { AI_CHAT_THREAD_SKELETON_BLOCKS } from "./message-display";

export const AgentChatThreadLoadingSkeleton = () => (
  <>
    <div
      aria-hidden={"true"}
      data-testid={"ai-chat-thread-loading-skeleton"}
      className={"flex w-full min-h-19 p-3 box-border pointer-events-none"}
    >
      <Skeleton className={"w-full h-9 box-border"} />
    </div>
    {AI_CHAT_THREAD_SKELETON_BLOCKS.map((lineWidths, blockIndex) => (
      <div
        key={blockIndex}
        aria-hidden={"true"}
        className={"flex py-2 px-2 pointer-events-none"}
      >
        <div className={"flex flex-1 min-w-0 flex-col gap-2.5 pt-0.5"}>
          {lineWidths.map((lineWidth, lineIndex) => (
            <Skeleton
              key={lineIndex}
              className={"max-w-full h-3.75"}
              style={{
                width: lineWidth,
              }}
            />
          ))}
        </div>
      </div>
    ))}
  </>
);
