import type { MouseEvent } from "react";
import {
  Avatar,
  AvatarImage,
  AvatarFallback,
} from "@/features/core/ui/coss/avatar";
import { Button } from "@/features/core/ui/coss/button";
import { Skeleton } from "@/features/core/ui/coss/skeleton";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { LOW_CREDIT_REMINDER_THRESHOLDS_MICROS } from "@app/common/features/core/utils/billing/content-save-prices";
import {
  formatCredits,
  formatCreditsCompact,
  getTotalUsageBalanceMicros,
} from "@app/common/features/core/utils/billing/usage-balance";
import { MessagesSquareIcon, SettingsIcon, XIcon } from "@/features/icons/ui";
import { useResolvedImageCandidateWithBgModules } from "@/features/image-support/ui/use-resolved-image-candidate";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { getHostedMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  getMemexUserAvatarUrl,
  MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import type { DashboardDisplayContext } from "../../utils/action-bar-layout";
import type { DashboardActionBarLogic } from "../dashboard-action-bar-logic";

export const DashboardActionBarAccountActions = ({
  logic,
  state,
  displayContext,
  isMobileSidebarContext,
  tooltipPlacement,
  popoutPlacement,
  userId,
  userName,
  userEmail,
  featurebaseJwtToken,
  userEntitlements,
  hasAuthSession,
  currentColorTheme,
  currentThemePreference,
  settingsIsActive,
  legalPageQuery,
  onOpenSettings,
  onLogout,
  profileTargetElement,
  setProfileTargetElement,
}: {
  logic: DashboardActionBarLogic;
  state: DashboardActionBarLogic["state"];
  displayContext: DashboardDisplayContext;
  isMobileSidebarContext: boolean;
  tooltipPlacement: "left" | "right";
  popoutPlacement: "left-end" | "right-end";
  userId: string | undefined;
  userName: string | null | undefined;
  userEmail: string | null | undefined;
  featurebaseJwtToken: string | null | undefined;
  userEntitlements: Parameters<typeof getTotalUsageBalanceMicros>[0];
  hasAuthSession: boolean | null | undefined;
  currentColorTheme: "light" | "dark";
  currentThemePreference: UIThemePreference;
  settingsIsActive: boolean;
  legalPageQuery: string;
  onOpenSettings: () => void;
  onLogout: () => void;
  profileTargetElement: HTMLElement | null;
  setProfileTargetElement: (element: HTMLElement | null) => void;
}) => {
  const context = useUIContext();
  const { accountMenu } = useUICapabilities();
  const { MemexMenuOverlay } = accountMenu;
  const isAuthenticated = userId != null;
  const usageBalanceMicros = getTotalUsageBalanceMicros(userEntitlements);
  const creditsNumberLabel = formatCredits(usageBalanceMicros);
  const creditsCompactLabel =
    formatCreditsCompact(usageBalanceMicros).toLowerCase();
  const creditsLabel = `${creditsNumberLabel} credits`;
  const isLowOnCredits =
    usageBalanceMicros <= LOW_CREDIT_REMINDER_THRESHOLDS_MICROS[0];
  const showAccountActions = !accountMenu.hideSidebarAccountActions;
  const userAvatarUrl =
    showAccountActions && userId
      ? getMemexUserAvatarUrl(userId, context.services.runtimeConfig)
      : undefined;
  const { resolvedSrc: userAvatarSrc, status: userAvatarStatus } =
    useResolvedImageCandidateWithBgModules(userAvatarUrl, context.bgModules, {
      maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
    });
  // The account slot shows from the first frame; only a dashboard known to be signed out has none.
  const shouldShowAccountSlot =
    showAccountActions && (isAuthenticated || hasAuthSession !== false);
  // One skeleton covers the unknown user, the avatar resolution and the image load, so the slot switches once: to the image or the letter.
  const isAccountAvatarLoading =
    !isAuthenticated ||
    (userAvatarStatus === "ready"
      ? state.accountAvatarSettledSrc !== userAvatarSrc
      : userAvatarStatus !== "unavailable");
  const handleOpenHelpChat = (event: MouseEvent<HTMLElement>) => {
    void logic.toggleHelpChat({
      anchor: event.currentTarget,
      fallbackToHelpDesk: displayContext === "sidebar",
    });
  };
  return (
    <>
      {isAuthenticated && !isMobileSidebarContext ? (
        <LazyTooltip
          render={
            <Button
              onClick={onOpenSettings}
              onMouseEnter={() =>
                context.uiCapabilities.dashboard.preloadSettings(
                  context.bgModules.errorHandling,
                )
              }
              onFocus={() =>
                context.uiCapabilities.dashboard.preloadSettings(
                  context.bgModules.errorHandling,
                )
              }
              variant={"ghost"}
              size="icon-xl"
              aria-label="Settings"
              aria-pressed={settingsIsActive}
            >
              {<SettingsIcon className="shrink-0 size-4.5 sm:size-4" />}
            </Button>
          }
          side={tooltipPlacement}
          align="center"
          sideOffset={4}
          content={"Settings"}
        />
      ) : null}
      {showAccountActions && isAuthenticated && !isMobileSidebarContext ? (
        <LazyTooltip
          render={
            <Button
              onClick={handleOpenHelpChat}
              loading={state.helpChatState === "running"}
              variant={"ghost"}
              size="icon-xl"
              aria-label={state.isHelpChatOpen ? "Close chat" : "Chat with us"}
            >
              {state.isHelpChatOpen ? (
                <XIcon className="shrink-0 size-4.5 sm:size-4" />
              ) : (
                <MessagesSquareIcon className="shrink-0 size-4.5 sm:size-4" />
              )}
            </Button>
          }
          side={tooltipPlacement}
          align="center"
          sideOffset={4}
          content={state.isHelpChatOpen ? "Close chat" : "Chat with us"}
        />
      ) : null}
      {showAccountActions && isAuthenticated ? (
        <LazyTooltip
          render={
            <Button
              onClick={() => {
                void context.globalLogic.requestUpgradeFlow({
                  source: "dashboard-action-bar-credits",
                });
              }}
              variant={"ghost"}
              size={displayContext === "sidebar" ? "icon-xl" : "sm"}
              aria-label={`${creditsLabel} left`}
            >
              <span className="text-xs">{creditsCompactLabel}</span>
            </Button>
          }
          side={tooltipPlacement}
          align="center"
          sideOffset={4}
          content={
            isLowOnCredits
              ? `${creditsLabel} left. Credits are running low`
              : `${creditsLabel} left`
          }
        />
      ) : null}
      {shouldShowAccountSlot ? (
        <LazyTooltip
          render={
            <Button
              type="button"
              aria-label="Open account menu"
              aria-expanded={state.isProfileMenuOpen}
              onMouseDown={(event) => event.preventDefault()}
              onClick={logic.toggleProfileMenu}
              ref={setProfileTargetElement}
              variant={"ghost"}
              size={displayContext === "sidebar" ? "icon-xl" : "icon"}
              aria-pressed={state.isProfileMenuOpen}
              disabled={isAccountAvatarLoading}
            >
              <Avatar>
                <AvatarImage
                  src={userAvatarSrc ?? undefined}
                  alt={userName ?? userEmail ?? "Account"}
                  onLoadingStatusChange={(status) =>
                    logic.setAccountAvatarImageStatus(userAvatarSrc, status)
                  }
                />
                {isAccountAvatarLoading ? (
                  <Skeleton className="size-full" />
                ) : (
                  <AvatarFallback>
                    {(userName ?? userEmail ?? "?").slice(0, 1).toUpperCase()}
                  </AvatarFallback>
                )}
              </Avatar>
            </Button>
          }
          side={tooltipPlacement}
          align="center"
          sideOffset={4}
          content={"Account"}
        />
      ) : null}
      {isAuthenticated &&
        (state.isProfileMenuOpen || state.hasProfileMenuMounted) &&
        profileTargetElement && (
          <MemexMenuOverlay
            isOpen={state.isProfileMenuOpen}
            targetRef={profileTargetElement}
            placement={popoutPlacement}
            offset={12}
            onClose={logic.closeProfileMenu}
            currentThemePreference={currentThemePreference}
            featurebaseJwtToken={featurebaseJwtToken}
            helpTheme={currentColorTheme}
            privacyUrl={getHostedMemexUrl(`/privacy${legalPageQuery}`)}
            onOpenSettings={onOpenSettings}
            openChatWithUsInHelpView={displayContext === "sidebar"}
            onSelectTheme={(option) => {
              void context.globalLogic.setColorThemePreference(option);
            }}
            onLogout={onLogout}
          />
        )}
    </>
  );
};
