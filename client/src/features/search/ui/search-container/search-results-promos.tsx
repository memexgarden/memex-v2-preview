import type {
  SearchResultsListItem,
  SearchResultsPromoItem,
  SearchResultsSectionTitleItem,
} from "./search-result-types";
import type { TwitterClaimDashboardNotice } from "@/features/auth/types";
import { Button } from "@/features/core/ui/coss/button";
import {
  Card as SharedCard,
  CardAction,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/features/core/ui/coss/card";
import { XIcon } from "@/features/icons/ui";
import Icon from "@/features/core/ui/components/icon";
import googlePlayIcon from "@/files/icons/googlePlayIcon.svg";
import { ResolvedImage } from "@/features/core/live/ui/ui-capabilities";

export const TWITTER_INSTALL_PROMO_RENDER_KEY = "twitter-install-promo";
export const CLAIM_TWITTER_ACCOUNT_RENDER_KEY = "claim-twitter-account";
export function insertInlinePromoIntoSearchResults<T>(
  results: T[],
  promo: T,
): T[] {
  if (results.length === 0) {
    return results;
  }
  if (results.length === 1) {
    return [...results, promo];
  }
  return [...results.slice(0, 1), promo, ...results.slice(1)];
}
/** An item of the list that is not a result: a promo or a section title. */
export const isSearchResultsPromoItem = (
  item: SearchResultsListItem,
): item is SearchResultsPromoItem | SearchResultsSectionTitleItem =>
  "listItemType" in item;
export const getTwitterClaimDashboardNoticeTitle = (
  notice: TwitterClaimDashboardNotice,
): string =>
  notice.kind === "claimed"
    ? `Welcome ${notice.displayName ?? ""}`.trim()
    : `You couldn't claim @${notice.expectedTwitterHandle}'s account so we created a new one`;
export const TWITTER_INSTALL_PROMO_DESCRIPTION =
  "Works for X posts, likes, bookmarks, retweets, YouTube, Tiktok, Reddit, Images and websites";
export const TwitterInstallPromoCard = ({
  title,
  description,
  onDismiss,
  onOpenLearnMore,
}: {
  title: string;
  description: string;
  onDismiss?: () => void;
  onOpenLearnMore: () => void;
}) => (
  <SharedCard className="w-full max-w-xl">
    <CardHeader>
      <CardTitle render={<h3 />}>{title}</CardTitle>
      <CardDescription>{description}</CardDescription>
      {onDismiss != null ? (
        <CardAction>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onDismiss}
            aria-label="Dismiss twitter claim notice"
            title="Dismiss"
          >
            <XIcon />
          </Button>
        </CardAction>
      ) : null}
    </CardHeader>
    <CardPanel>
      <div className="flex items-center justify-between gap-2">
        <div aria-hidden="true" className="flex items-center gap-2">
          <Icon icon="chrome" size="22px" originalImage />
          <Icon icon="apple" size="22px" originalImage />
          <ResolvedImage
            src={googlePlayIcon}
            className="block size-5.5"
            alt=""
          />
        </div>
        <Button size="sm" onClick={onOpenLearnMore}>
          {"Learn More"}
        </Button>
      </div>
    </CardPanel>
  </SharedCard>
);
