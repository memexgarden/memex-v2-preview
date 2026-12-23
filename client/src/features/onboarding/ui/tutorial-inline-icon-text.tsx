import type { OnboardingTutorialStepIcon } from "@app/common/features/onboarding/types";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import {
  BookmarkIcon,
  HashIcon,
  HeartIcon,
  SearchIcon,
} from "@/features/icons/ui";
import type { IconSource } from "@/features/icons/types";

/** The onboarding flow (shared with the server) names its step icons by key. */
const TUTORIAL_STEP_ICONS: Record<OnboardingTutorialStepIcon, IconSource> = {
  heartEmpty: HeartIcon,
  bookmark: BookmarkIcon,
  hashtag: HashIcon,
  searchIcon: SearchIcon,
  memexLogo: "memexLogo",
};

export function renderInlineIconText(params: {
  description: string;
  icon: OnboardingTutorialStepIcon;
}) {
  const firstQuoteIndex = params.description.indexOf('"');
  if (firstQuoteIndex < 0) {
    return params.description;
  }

  const secondQuoteIndex = params.description.indexOf('"', firstQuoteIndex + 1);
  if (secondQuoteIndex < 0) {
    return params.description;
  }

  const prefix = params.description.slice(0, firstQuoteIndex);
  const suffix = params.description.slice(secondQuoteIndex + 1);

  return (
    <>
      {prefix}
      <span className="inline-flex items-center justify-center mx-0.5">
        <SourceIcon icon={TUTORIAL_STEP_ICONS[params.icon]} size="14px" />
      </span>
      {suffix}
    </>
  );
}
