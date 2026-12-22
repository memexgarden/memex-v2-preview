import {
  mobileActionButtonType,
  YoutubeMobileActionRow,
} from "./youtube-mobile-action-row";
import {
  YoutubeSaveVideoButton,
  YoutubeTranscriptButton,
} from "./youtube-save-and-transcript-buttons";
import { isContentEntitySaved } from "./is-content-entity-saved";
import { YoutubeSummarizeTooltip } from "./youtube-summarize-tooltip";
import { TimedActionLabel } from "./timed-action-label";
import {
  YoutubeAddNoteAction,
  YoutubeDesktopSnapshotAction,
} from "./youtube-timed-action-buttons";
import {
  DesktopPlaybackSpeedControl,
  PlaybackSpeedSlider,
} from "./youtube-playback-speed-controls";
import { useYoutubeInjectionThemeSync } from "./use-youtube-injection-theme-sync";
import { useYoutubeMobileShellHeight } from "./use-youtube-mobile-shell-height";
import { useYoutubeActionBarZoomFit } from "./use-youtube-action-bar-zoom-fit";
import { PlayerButtonWrapperStyle } from "./player-button-wrapper-style";
import type { CSSProperties } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Toolbar } from "@/features/core/ui/coss/toolbar";
import { getYoutubeActionTimes } from "./youtube-action-times";

import {
  Collapsible,
  CollapsiblePanel,
} from "@/features/core/ui/coss/collapsible";
import { createOverlayEnvironmentPortal } from "@/features/core/ui/components/overlay";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { OnboardingStepHighlight } from "@/features/onboarding/ui/step-highlight";

import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-logic";
import { useUIContext } from "@/ui-scripts/context-provider";
import type { ExtUIContextType } from "@/ui-scripts/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import Icon from "@/features/icons/icon";
import { getInjectionShadowRoot } from "../host-shadow-root";
import { isLandingYoutubeDemoInjectionSurface } from "../../utils/youtube-injection-surface";
import { YouTubeInjectionLogic } from "./youtube-injection-logic";
import { YouTubeInjectionViewLogic } from "./youtube-injection-view-logic";

import type { ViewerYoutubeToolMode } from "@/features/content-viewer/types";
import { resolveCurrentContentEntity } from "@/ui-scripts/content-entity-cache";
import { getNativeTitle } from "@/utils/native-title";
import { useThemeState } from "@/features/ui-theme/provider";
import { VideoRangeSelector } from "../video-range-selector";

import type { SidebarRuntimeRenderMode } from "@/features/in-page-ui/sidebar-runtime/types";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { ScrollTextIcon } from "@/features/icons";

export interface Props {
  compactReader?: boolean;
  renderMode?: SidebarRuntimeRenderMode;
  showTutorialActionBarFrame?: boolean;
  initialToolMode?: ViewerYoutubeToolMode;
  contextOverride?: ExtUIContextType<ContentScriptGlobalUILogic>;
  viewerActionBarMountPoint?: HTMLElement | null;
  viewerSourceUrl?: string;
}

export const YouTubeInjection = (props: Props) => {
  if (props.contextOverride) {
    return (
      <YouTubeInjectionContent {...props} context={props.contextOverride} />
    );
  }

  return <YouTubeInjectionWithDefaultContext {...props} />;
};

const YouTubeInjectionWithDefaultContext = (props: Props) => {
  const context = useUIContext<ContentScriptGlobalUILogic>();
  return <YouTubeInjectionContent {...props} context={context} />;
};

const YouTubeInjectionContent = (
  props: Props & {
    context: ExtUIContextType<ContentScriptGlobalUILogic>;
  },
) => {
  const context = props.context;
  const { isDark } = useThemeState();
  const { logic, state } = useLogic({
    LogicClass: YouTubeInjectionLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
    },
    inputs: {
      events: context.events,
      uiCapabilities: context.uiCapabilities,
      shadowRoot: context.shadowRoot,
      viewerActionBarMountPoint: props.viewerActionBarMountPoint ?? null,
      viewerSourceUrl: props.viewerSourceUrl,
    },
  });
  const injectionShadowRoot = state.mountPoint
    ? getInjectionShadowRoot(state.mountPoint)
    : undefined;
  const globalLogic = context.globalLogic;
  const globalState = useLogicState(globalLogic);
  const loadState = globalState.loadState;
  const csLoadState = globalState.csLoadState;
  const isTutorialDomain = globalState.isTutorialDomain;
  const deviceInfo = globalState.deviceInfo;
  const currentContentEntityType =
    resolveCurrentContentEntity(globalState)?.type;
  const isCurrentContentEntitySaved = isContentEntitySaved(globalState);
  const viewerYoutubeInjectionIntegration = state.viewerIntegration;
  const viewerOwnerDocument =
    props.viewerActionBarMountPoint?.ownerDocument ??
    viewerYoutubeInjectionIntegration?.ownerDocument;
  const isViewerYoutubeInjection =
    viewerYoutubeInjectionIntegration != null ||
    props.viewerActionBarMountPoint != null;
  const isYoutubeContentEntity =
    currentContentEntityType === "youtube" ||
    currentContentEntityType === "youtubeShorts";
  const isSaved = state.hasLocalSaveFeedback || isCurrentContentEntitySaved;
  const isLandingYoutubeDemo =
    typeof window !== "undefined" && isLandingYoutubeDemoInjectionSurface();
  const isYoutubeInjectionSurface =
    state.isYoutubePage === true ||
    state.hasVideoPlayer === true ||
    isLandingYoutubeDemo ||
    isViewerYoutubeInjection ||
    isTutorialDomain === true;
  const isContentScriptReady =
    state.hasVideoPlayer === true ||
    isViewerYoutubeInjection ||
    isLandingYoutubeDemo ||
    csLoadState === "success";
  const isYoutubeContentReady =
    isYoutubeInjectionSurface &&
    isContentScriptReady &&
    (isYoutubeContentEntity ||
      state.hasVideoPlayer === true ||
      isViewerYoutubeInjection ||
      isLandingYoutubeDemo);
  const isMemexUIReady = isYoutubeContentReady && loadState === "success";
  const isLandingPageDemo =
    isLandingYoutubeDemo ||
    (typeof window !== "undefined" &&
      (window as Window & { __memex_lp_injected?: boolean })
        .__memex_lp_injected === true);
  const isMobileInjection =
    deviceInfo?.isMobileAppWebView === true
      ? deviceInfo.presentation === "touch"
      : props.renderMode === "mobile-browser" ||
        deviceInfo?.isMobilePreview === true;
  const { logic: viewLogic, state: viewState } = useLogic({
    LogicClass: YouTubeInjectionViewLogic,
    deps: { injectionIdentity: logic.viewIdentity },
    inputs: {
      isMemexUIReady,
      syncMountPoints: logic.syncMountPoints,
      openTranscriptInSidebar: logic.openTranscriptInSidebar,
      summarizeVideo: logic.summarizeVideo,
      isMobileInjection,
      initialToolMode: props.initialToolMode,
    },
  });
  const { containerRef, actionBarFrameRef, actionBarRef } = viewLogic;
  const { actionBarZoom, mobileShellHeight } = viewState;
  const shouldRenderYoutubeInjectionUI = isMobileInjection
    ? isYoutubeContentReady
    : isMemexUIReady;
  const isToolModeInjection = props.initialToolMode != null;
  const isEmbedAddNoteDisabled =
    (isViewerYoutubeInjection || isLandingPageDemo) && !state.hasVideoStarted;
  const transcriptActionButtonType = mobileActionButtonType(false);

  const actionBarFollowsYoutubeTheme =
    globalState.colorThemePreference == null ||
    globalState.colorThemePreference === "system";
  const isOnYoutubePage = !isViewerYoutubeInjection && !isLandingPageDemo;

  useYoutubeInjectionThemeSync({
    state,
    isDark,
    actionBarFollowsYoutubeTheme,
    isOnYoutubePage,
  });

  useYoutubeMobileShellHeight({ state, isMobileInjection, viewLogic });

  useYoutubeActionBarZoomFit({
    state,
    isMobileInjection,
    isSaved,
    viewLogic,
  });

  const actionTooltipPortalRoot = state.mountPoint ?? viewerOwnerDocument?.body;
  const rangeSelector = (
    <VideoRangeSelector
      compactReader={props.compactReader}
      onChange={logic.updateRange}
      onSeek={logic.jumpToTime}
      selection={state.timelineSelection}
      portalContainer={injectionShadowRoot}
      videoDuration={state.videoDuration}
      videoTime={state.videoTime}
    />
  );
  const speedControl = (
    <PlaybackSpeedSlider
      isMobileInjection={isMobileInjection}
      playbackSpeed={state.playbackSpeed}
      setPlaybackSpeed={(speed) => logic.setPlaybackSpeed(speed)}
    />
  );
  const transcriptButton = (
    <YoutubeTranscriptButton
      variant={transcriptActionButtonType}
      isMobileInjection={isMobileInjection}
      logic={logic}
    />
  );

  const {
    currentTimestamp,
    noteTimestamp,
    addNoteTooltip,
    snapshotTooltip,
    summarizeScopeTooltip,
  } = getYoutubeActionTimes(state);
  const summarizeTooltip = (
    <YoutubeSummarizeTooltip summarizeScopeTooltip={summarizeScopeTooltip} />
  );

  if (props.compactReader) {
    return state.mountPoint
      ? createOverlayEnvironmentPortal(
          rangeSelector,
          getInjectionShadowRoot(state.mountPoint),
        )
      : null;
  }

  return (
    <>
      <>
        <PlayerButtonWrapperStyle mountPoint={state.playerButtonMountPoint} />
        {shouldRenderYoutubeInjectionUI &&
          state.mountPoint &&
          state.isInterfaceVisible &&
          createOverlayEnvironmentPortal(
            <div
              ref={containerRef}
              dir="ltr"
              onPointerEnter={() => viewLogic.setTimelineHovered(true)}
              onPointerLeave={() => viewLogic.setTimelineHovered(false)}
              onFocus={viewLogic.handleTimelineFocus}
              onBlur={viewLogic.handleTimelineBlur}
              style={
                mobileShellHeight == null
                  ? undefined
                  : ({
                      "--memex-youtube-mobile-shell-height": `${mobileShellHeight}px`,
                    } as CSSProperties & {
                      "--memex-youtube-mobile-shell-height": string;
                    })
              }
              className={cn(
                `w-full min-h-0 flex flex-col overflow-hidden text-foreground ${isLandingPageDemo || isMobileInjection ? "my-0 h-full" : "my-3 h-auto"} ${isMobileInjection ? "max-h-full bg-background" : "max-h-none"}`,
                undefined,
              )}
            >
              {isMobileInjection && (
                <div className="flex-none bg-muted">{rangeSelector}</div>
              )}
              <div
                ref={actionBarFrameRef}
                style={
                  {
                    "--memex-youtube-action-bar-zoom": actionBarZoom,
                  } as CSSProperties & {
                    "--memex-youtube-action-bar-zoom": number;
                  }
                }
                className={cn(
                  `relative flex-none w-full box-border self-stretch  ${isMobileInjection ? "overflow-hidden @container max-h-15 border-b-0" : "overflow-visible @container max-h-none"} `,
                  undefined,
                )}
              >
                <Toolbar
                  ref={actionBarRef}
                  style={
                    isMobileInjection
                      ? {
                          zoom: "var(--memex-youtube-action-bar-zoom, 1)",
                        }
                      : undefined
                  }
                  className={
                    isMobileInjection
                      ? "box-border w-full max-h-15 overflow-hidden origin-top-left"
                      : undefined
                  }
                >
                  {isMobileInjection ? (
                    <YoutubeMobileActionRow
                      addNoteAction={
                        <YoutubeAddNoteAction
                          label="Note"
                          isMobile={true}
                          isEmbedAddNoteDisabled={isEmbedAddNoteDisabled}
                          addNoteTooltip={addNoteTooltip}
                          noteTimestamp={noteTimestamp}
                          actionTooltipPortalRoot={actionTooltipPortalRoot}
                          logic={logic}
                        />
                      }
                      transcriptButton={transcriptButton}
                      takeSnapshotLoadState={state.takeSnapshotLoadState}
                      snapshotTooltip={snapshotTooltip}
                      summarizeTooltip={summarizeTooltip}
                      actionTooltipPortalRoot={actionTooltipPortalRoot}
                      logic={logic}
                    />
                  ) : (
                    <div
                      className={cn(
                        "grid min-w-0 flex-1 grid-cols-3 items-center gap-1",
                        isToolModeInjection || isViewerYoutubeInjection
                          ? "@xl:grid-cols-5"
                          : "@xl:grid-cols-6",
                      )}
                    >
                      {!isToolModeInjection && !isViewerYoutubeInjection && (
                        <div className={"flex min-w-0"}>
                          <YoutubeSaveVideoButton
                            isSaved={isSaved}
                            logic={logic}
                          />
                        </div>
                      )}

                      <div className={"flex min-w-0"}>
                        <YoutubeDesktopSnapshotAction
                          isViewerYoutubeInjection={isViewerYoutubeInjection}
                          snapshotTooltip={snapshotTooltip}
                          currentTimestamp={currentTimestamp}
                          takeSnapshotLoadState={state.takeSnapshotLoadState}
                          actionTooltipPortalRoot={actionTooltipPortalRoot}
                          logic={logic}
                        />
                      </div>

                      <div className={"flex min-w-0"}>
                        <YoutubeAddNoteAction
                          label="Add Note"
                          isMobile={false}
                          isEmbedAddNoteDisabled={isEmbedAddNoteDisabled}
                          addNoteTooltip={addNoteTooltip}
                          noteTimestamp={noteTimestamp}
                          actionTooltipPortalRoot={actionTooltipPortalRoot}
                          logic={logic}
                        />
                      </div>

                      <div className={"flex min-w-0"}>
                        <OnboardingStepHighlight
                          substepIds={["summarize-youtube"]}
                          className={cn("w-full", undefined)}
                        >
                          <LazyTooltip
                            render={
                              <ButtonComponent
                                variant="ghost"
                                className="group/timed-action w-full min-w-0"
                                size={"sm"}
                                data-action-id="youtube-summarize"
                                onClick={(event) =>
                                  logic.summarizeVideo({
                                    adjustPrompt: event.shiftKey,
                                  })
                                }
                              >
                                {
                                  <>
                                    {
                                      <ScrollTextIcon
                                        size="16px"
                                        className="shrink-0"
                                      />
                                    }
                                    <TimedActionLabel
                                      label="Summarize"
                                      timestamp={currentTimestamp}
                                    />
                                  </>
                                }
                              </ButtonComponent>
                            }
                            portalContainer={actionTooltipPortalRoot}
                            side="bottom"
                            align="center"
                            sideOffset={4}
                            content={summarizeTooltip}
                          />
                        </OnboardingStepHighlight>
                      </div>

                      <div className={"flex min-w-0"}>{transcriptButton}</div>

                      <DesktopPlaybackSpeedControl
                        playbackSpeed={state.playbackSpeed}
                        setPlaybackSpeed={(speed) =>
                          logic.setPlaybackSpeed(speed)
                        }
                        speedControlsPinned={viewState.speedControlsPinned}
                        onToggleSpeedControls={viewLogic.toggleSpeedControls}
                      />
                      <Collapsible
                        open={
                          isViewerYoutubeInjection || viewState.timelineOpen
                        }
                        className="contents"
                      >
                        <CollapsiblePanel className="col-span-full min-w-0 motion-reduce:transition-none">
                          {rangeSelector}
                        </CollapsiblePanel>
                      </Collapsible>
                    </div>
                  )}
                </Toolbar>
              </div>
            </div>,
            getInjectionShadowRoot(state.mountPoint),
          )}
        {shouldRenderYoutubeInjectionUI &&
          isMobileInjection &&
          state.mobileSpeedControlAnchor &&
          createOverlayEnvironmentPortal(
            speedControl,
            getInjectionShadowRoot(state.mobileSpeedControlAnchor),
          )}
        {isMemexUIReady &&
          state.playerButtonMountPoint &&
          createOverlayEnvironmentPortal(
            <PlayerButton onClick={() => logic.toggleInterface()} />,
            getInjectionShadowRoot(state.playerButtonMountPoint),
          )}
      </>
    </>
  );
};

const PlayerButton = ({ onClick }: { onClick: () => void }) => (
  <ButtonComponent
    title={getNativeTitle("Memex: Add Note")}
    aria-label="Memex: Add Note"
    variant="ghost"
    size="icon"
    className="ytp-button h-full align-top"
    onClick={(event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    }}
  >
    <Icon icon="memexLogo" size="20px" />
  </ButtonComponent>
);
