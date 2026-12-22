import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { BookOpenIcon, HeartIcon } from "@/features/icons/ui";
import type { YouTubeInjectionLogic } from "./youtube-injection-logic";

export const YoutubeTranscriptButton = ({
  variant,
  isMobileInjection,
  logic,
}: {
  variant: "default" | "ghost";
  isMobileInjection: boolean;
  logic: YouTubeInjectionLogic;
}) => (
  <ButtonComponent
    variant={variant}
    className={isMobileInjection ? undefined : "w-full min-w-0"}
    size={"sm"}
    onClick={() => logic.openTranscriptInSidebar()}
  >
    {
      <>
        {<BookOpenIcon size="16px" className="shrink-0" />}
        {"Transcript"}
      </>
    }
  </ButtonComponent>
);

export const YoutubeSaveVideoButton = ({
  isSaved,
  logic,
}: {
  isSaved: boolean;
  logic: YouTubeInjectionLogic;
}) => (
  <ButtonComponent
    variant="ghost"
    className="w-full min-w-0"
    size={"sm"}
    onClick={() => logic.saveVideo()}
    aria-pressed={isSaved}
  >
    {
      <>
        {isSaved ? (
          <HeartIcon size="16px" className="shrink-0" fill="currentColor" />
        ) : (
          <HeartIcon size="16px" className="shrink-0" />
        )}
        {isSaved ? "Saved" : "Save Video"}
      </>
    }
  </ButtonComponent>
);
