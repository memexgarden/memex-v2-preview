import { useOverlay } from "@/features/core/ui/components/overlay";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/features/core/ui/coss/empty";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { ReactNode } from "react";
import Icon from "@/features/core/ui/components/icon";
import type { IconKeys } from "@/features/icons/types";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
} from "@/features/core/ui/coss/dialog";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet/ui";
import { MobileSheetButton } from "@/features/mobile-bottom-sheet/ui/sheet-button";
import { SupportedContentPills } from "@/features/core/ui/components/supported-content-pills";
import {
  getSubscriptionLoginText,
  SubscriptionLogin,
} from "@/features/core/ui/subscription-login";
import { useLogic } from "@/features/core/logic/use-logic";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  AgentPluginSetupLogic,
  type AgentPluginSetupLogicState,
} from "./logic";
import type { AgentPluginId, AgentPluginSetupProps } from "../../types";
import type { ConnectProviderSubscription } from "@/features/ai-runtime/logic/types";
import {
  BookmarkIcon,
  CheckIcon,
  ChevronLeftIcon,
  ForwardIcon,
  GlobeIcon,
  MessageSquareIcon,
  MonitorIcon,
  XIcon,
} from "@/features/icons/ui";

const AGENT_PLUGIN_OPTIONS: Array<{
  id: AgentPluginId;
  label: string;
  icon: IconKeys;
}> = [
  {
    id: "chatgpt",
    label: "ChatGPT",
    icon: "appChatgpt",
  },
  {
    id: "claude",
    label: "Claude",
    icon: "claude",
  },
  {
    id: "grok",
    label: "Grok",
    icon: "aiProviderXAi",
  },
];
const SUBSCRIPTION_LABELS: Record<AgentPluginId, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
};
const AGENT_PLUGIN_LABELS: Record<AgentPluginId, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
};
const TITLE_ID = "external-agent-connection-title";
type AgentPluginSetupViewProps = {
  logic: AgentPluginSetupLogic;
  state: AgentPluginSetupLogicState;
  entryAnimationDelayMs: number;
  allowSkipPluginSetup: boolean;
  initialTitle?: ReactNode;
  initialSubtitle?: ReactNode;
  isMobile: boolean;
  subscriptionOnly: boolean;
  onUseOpenRouter?: () => void;
};
export function AgentPluginSetup({
  source,
  entryAnimationDelayMs = 0,
  allowSkipPluginSetup = false,
  initialTitle,
  initialSubtitle,
  initialAgentPlugin,
  initialAgentConnectionEstablished = false,
  useExternalAppSetupForGrok = false,
  isMobile = false,
  subscriptionOnly = false,
  onUseOpenRouter,
  onConnected,
  onClose,
  connectProviderSubscription,
}: AgentPluginSetupProps & {
  connectProviderSubscription: ConnectProviderSubscription;
}) {
  const context = useUIContext() as ExtUIContextType;
  const logicInputs1 = {
    context,
    source,
    initialAgentPlugin,
    initialAgentConnectionEstablished,
    useExternalAppSetupForGrok,
    subscriptionOnly,
    onConnected,
  };
  const { logic, state } = useLogic({
    LogicClass: AgentPluginSetupLogic,
    deps: { connectProviderSubscription },
    inputs: logicInputs1,
  });
  if (source === "dashboard-ask") {
    return (
      <DashboardAgentPluginSetup
        logic={logic}
        state={state}
        entryAnimationDelayMs={entryAnimationDelayMs}
        allowSkipPluginSetup={allowSkipPluginSetup}
        initialTitle={initialTitle}
        initialSubtitle={initialSubtitle}
        isMobile={isMobile}
        subscriptionOnly={subscriptionOnly}
        onUseOpenRouter={onUseOpenRouter}
        onClose={onClose}
      />
    );
  }
  return (
    <OnboardingAgentPluginSetup
      logic={logic}
      state={state}
      entryAnimationDelayMs={entryAnimationDelayMs}
      allowSkipPluginSetup={allowSkipPluginSetup}
      initialTitle={initialTitle}
      initialSubtitle={initialSubtitle}
      isMobile={isMobile}
      subscriptionOnly={subscriptionOnly}
    />
  );
}
/**
 * Renders `DialogHeader` and `DialogPanel`; the host owns the `Dialog` root
 * and a `DialogPopup` with `showCloseButton={false}`.
 */
function DashboardAgentPluginSetup({
  logic,
  state,
  entryAnimationDelayMs,
  allowSkipPluginSetup,
  initialTitle,
  initialSubtitle,
  isMobile,
  subscriptionOnly,
  onUseOpenRouter,
  onClose,
}: AgentPluginSetupViewProps & {
  onClose?: () => void;
}) {
  const selectedAgentOption = AGENT_PLUGIN_OPTIONS.find(
    (agent) => agent.id === state.selectedAgentPlugin,
  );
  let title: ReactNode = null;
  let description: ReactNode = null;
  let onBack: (() => void) | null = null;
  if (state.step === "select-provider") {
    title = initialTitle ?? "Ask questions about everything you saved";
    description = initialSubtitle ?? "Connect your AI agent to continue";
  } else if (state.step === "oauth-code" || state.step === "oauth-waiting") {
    onBack = logic.resetSelection;
  } else if (state.step === "choose-destination") {
    title = (
      <>
        From where do you want to
        <br />
        talk to your Memex?
      </>
    );
    onBack = logic.resetSelection;
  } else if (state.step === "plugin-waiting") {
    onBack = logic.returnToDestinationSelection;
  }
  // The phone sheet shows the sign-in title and description beside the
  // Back button instead of in the body.
  const loginText =
    isMobile &&
    state.selectedAgentPlugin != null &&
    (state.step === "oauth-code" || state.step === "oauth-waiting")
      ? getSubscriptionLoginText({
          providerLabel: (subscriptionOnly
            ? SUBSCRIPTION_LABELS
            : AGENT_PLUGIN_LABELS)[state.selectedAgentPlugin],
          ceremony: state.subscriptionCeremony,
          isWaiting: state.step === "oauth-waiting",
          codeSubmissionState: state.claudeCodeSubmissionState,
        })
      : null;
  return (
    <>
      <DialogHeader
        className={isMobile && !onBack ? "mt-2 text-center" : undefined}
      >
        <div
          className={cn(
            "flex items-center gap-2",
            isMobile && !onBack && "justify-center",
          )}
        >
          {onBack && isMobile ? (
            <Button
              onClick={onBack}
              aria-label="Back"
              variant="ghost"
              size="icon-sm"
            >
              <ChevronLeftIcon />
            </Button>
          ) : onBack ? (
            <Button onClick={onBack} variant="ghost" size="sm">
              <ChevronLeftIcon />
              Back
            </Button>
          ) : title ? (
            <DialogTitle id={TITLE_ID}>{title}</DialogTitle>
          ) : null}
          {loginText ? (
            <div className="flex min-w-0 flex-col">
              <DialogTitle id={TITLE_ID}>{loginText.title}</DialogTitle>
              {loginText.description ? (
                <DialogDescription>{loginText.description}</DialogDescription>
              ) : null}
            </div>
          ) : null}
          {onClose && !isMobile ? (
            <Button
              onClick={onClose}
              className="ms-auto"
              aria-label="Close"
              variant="ghost"
              size="icon-sm"
            >
              <XIcon />
            </Button>
          ) : null}
        </div>
        {selectedAgentOption && state.step === "choose-destination" ? (
          <div className="flex items-center justify-center gap-2 text-muted-foreground text-sm">
            <Icon
              icon={selectedAgentOption.icon}
              originalImage={selectedAgentOption.id === "claude"}
            />
            {selectedAgentOption.label}
          </div>
        ) : null}
        {onBack && title ? (
          <DialogTitle id={TITLE_ID} className="text-center">
            {title}
          </DialogTitle>
        ) : null}
        {description ? (
          <DialogDescription>{description}</DialogDescription>
        ) : null}
      </DialogHeader>
      <DialogPanel>
        {renderSetupStep({
          logic,
          state,
          entryAnimationDelayMs,
          allowSkipPluginSetup,
          layout: "dialog",
          isMobile,
          subscriptionOnly,
          onUseOpenRouter,
        })}
      </DialogPanel>
      {state.isSupportedContentOpen ? (
        <SupportedContentOverlay
          isMobile={isMobile}
          onClose={logic.closeSupportedContent}
        />
      ) : null}
    </>
  );
}
function OnboardingAgentPluginSetup({
  logic,
  state,
  entryAnimationDelayMs,
  allowSkipPluginSetup,
  isMobile,
  subscriptionOnly,
}: AgentPluginSetupViewProps) {
  const onBack =
    state.step === "oauth-code" || state.step === "oauth-waiting"
      ? logic.resetSelection
      : state.step === "plugin-waiting"
        ? logic.returnToDestinationSelection
        : null;
  return (
    <>
      <div className={"flex w-full flex-col gap-4"}>
        {onBack ? (
          <Button
            onClick={onBack}
            className={"self-start"}
            variant={"ghost"}
            size={"sm"}
          >
            <ChevronLeftIcon />
            Back
          </Button>
        ) : null}
        {renderSetupStep({
          logic,
          state,
          entryAnimationDelayMs,
          allowSkipPluginSetup,
          layout: "inline",
          isMobile,
          subscriptionOnly,
        })}
      </div>
      {state.isSupportedContentOpen ? (
        <SupportedContentOverlay
          isMobile={isMobile}
          onClose={logic.closeSupportedContent}
        />
      ) : null}
    </>
  );
}
function renderSetupStep({
  logic,
  state,
  entryAnimationDelayMs,
  allowSkipPluginSetup,
  layout,
  isMobile,
  subscriptionOnly,
  onUseOpenRouter,
}: Pick<
  AgentPluginSetupViewProps,
  | "logic"
  | "state"
  | "entryAnimationDelayMs"
  | "allowSkipPluginSetup"
  | "isMobile"
  | "subscriptionOnly"
  | "onUseOpenRouter"
> & {
  layout: "dialog" | "inline";
}) {
  const selectedAgentPlugin = state.selectedAgentPlugin;
  const selectedAgentLabel = selectedAgentPlugin
    ? (subscriptionOnly ? SUBSCRIPTION_LABELS : AGENT_PLUGIN_LABELS)[
        selectedAgentPlugin
      ]
    : "";
  const selectedAgentOption = AGENT_PLUGIN_OPTIONS.find(
    (agent) => agent.id === selectedAgentPlugin,
  );
  const titleId = layout === "dialog" ? TITLE_ID : undefined;
  if (state.step === "select-provider") {
    return (
      <ProviderOptions
        logic={logic}
        entryAnimationDelayMs={entryAnimationDelayMs}
        isMobile={isMobile}
        subscriptionOnly={subscriptionOnly}
        onUseOpenRouter={onUseOpenRouter}
      />
    );
  }
  if (state.step === "oauth-code" || state.step === "oauth-waiting") {
    return (
      <Empty
        // The phone sheet shows the step text in its header, so the
        // body only needs the step's controls.
        className={isMobile && layout === "dialog" ? "p-0" : undefined}
      >
        <SubscriptionLogin
          providerLabel={selectedAgentLabel}
          showText={!(isMobile && layout === "dialog")}
          titleId={titleId}
          ceremony={state.subscriptionCeremony}
          isWaiting={state.step === "oauth-waiting"}
          authorizationCode={state.claudeAuthorizationCode}
          codeSubmissionState={state.claudeCodeSubmissionState}
          error={state.connectionError}
          onContinue={() => void logic.continueSubscriptionLogin()}
          onRetry={logic.retryLogin}
          onCodeChange={logic.setClaudeAuthorizationCode}
          onSubmitCode={() => void logic.submitClaudeAuthorizationCode()}
        />
      </Empty>
    );
  }
  if (state.step === "choose-destination") {
    return (
      <div className="flex flex-col gap-4">
        <div
          className={cn(
            layout === "dialog"
              ? "grid gap-3 sm:grid-cols-2"
              : "flex flex-col items-start gap-3",
          )}
        >
          <Button onClick={logic.connectWebApp} variant={"outline"} size={"lg"}>
            <GlobeIcon className="shrink-0" />
            Connect Web App
          </Button>
          <Button
            onClick={logic.connectDesktopApp}
            variant={"outline"}
            size={"lg"}
          >
            <MonitorIcon className="shrink-0" />
            Connect Desktop App
          </Button>
        </div>
        {allowSkipPluginSetup ? (
          <Button
            onClick={logic.skipPluginSetup}
            className={"self-center"}
            variant={"ghost"}
            size={"sm"}
          >
            Skip plugin setup
          </Button>
        ) : null}
        {state.connectionError ? (
          <Alert role={"alert"} variant={"error"}>
            <AlertDescription>{state.connectionError}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    );
  }
  if (state.step === "plugin-waiting") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia>
            <Spinner role={"status"} aria-label={"Loading"} />
          </EmptyMedia>
          <EmptyTitle id={titleId}>
            Waiting for {selectedAgentLabel} plugin
          </EmptyTitle>
          <EmptyDescription>
            Connecting the Memex Plugin/MCP in{" "}
            <span className="inline-flex items-center gap-1.5 align-middle">
              {selectedAgentOption ? (
                <Icon
                  icon={selectedAgentOption.icon}
                  size={16}
                  originalImage={selectedAgentOption.id === "claude"}
                />
              ) : null}
              {selectedAgentLabel}
            </span>
          </EmptyDescription>
        </EmptyHeader>
        {state.connectionError ? (
          <EmptyContent>
            <Alert role={"alert"} variant={"error"}>
              <AlertDescription>{state.connectionError}</AlertDescription>
            </Alert>
          </EmptyContent>
        ) : null}
      </Empty>
    );
  }
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CheckIcon />
        </EmptyMedia>
        <EmptyTitle id={titleId}>
          You&apos;re all set with {selectedAgentLabel}!
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <ul className="flex flex-col gap-3 text-left">
          <li className="flex items-start gap-3">
            <MessageSquareIcon className="size-5 shrink-0" />
            <span>Ask questions and write with Memex sources</span>
          </li>
          <li className="flex items-start gap-3">
            <ForwardIcon className="size-5 shrink-0" />
            <span>
              Hand off tasks via (mobile) voice memos or browser sidekick
            </span>
          </li>
          <li className="flex items-start gap-3">
            <BookmarkIcon className="size-5 shrink-0" />
            <span>
              Save &amp; transcribe{" "}
              <Button
                type={"button"}
                onClick={logic.openSupportedContent}
                onPointerEnter={logic.openSupportedContent}
                onFocus={logic.openSupportedContent}
                variant={"link"}
                size={"sm"}
              >
                15+ content types
              </Button>{" "}
              for high quality context
            </span>
          </li>
        </ul>
      </EmptyContent>
    </Empty>
  );
}
function ProviderOptions({
  logic,
  isMobile,
  subscriptionOnly,
  onUseOpenRouter,
}: Pick<
  AgentPluginSetupViewProps,
  | "logic"
  | "entryAnimationDelayMs"
  | "isMobile"
  | "subscriptionOnly"
  | "onUseOpenRouter"
>) {
  const getLabel = (id: AgentPluginId) =>
    (subscriptionOnly ? SUBSCRIPTION_LABELS : AGENT_PLUGIN_LABELS)[id];
  if (isMobile) {
    // The touch rows of the other bottom sheet menus.
    return (
      <div className="flex flex-col">
        {AGENT_PLUGIN_OPTIONS.map((agent) => (
          <MobileSheetButton
            key={agent.id}
            className="justify-center"
            onClick={() => logic.selectAgentPlugin(agent.id)}
          >
            <Icon icon={agent.icon} originalImage={agent.id === "claude"} />
            {getLabel(agent.id)}
          </MobileSheetButton>
        ))}
        {onUseOpenRouter ? (
          <MobileSheetButton
            className="justify-center"
            onClick={onUseOpenRouter}
          >
            <Icon icon="openrouter" />
            OpenRouter
          </MobileSheetButton>
        ) : null}
      </div>
    );
  }
  return (
    <div
      className={cn(
        "grid gap-3",
        onUseOpenRouter ? "sm:grid-cols-2" : "sm:grid-cols-3",
      )}
    >
      {AGENT_PLUGIN_OPTIONS.map((agent) => (
        <Button
          key={agent.id}
          onClick={() => logic.selectAgentPlugin(agent.id)}
          variant={"outline"}
          size={"lg"}
        >
          <Icon icon={agent.icon} />
          {getLabel(agent.id)}
        </Button>
      ))}
      {onUseOpenRouter ? (
        <Button onClick={onUseOpenRouter} variant={"outline"} size={"lg"}>
          <Icon icon="openrouter" />
          OpenRouter
        </Button>
      ) : null}
    </div>
  );
}
function SupportedContentOverlay({
  isMobile,
  onClose,
}: {
  isMobile: boolean;
  onClose: () => void;
}) {
  const context = useUIContext();

  const dialogOverlay = useOverlay({
    kind: "dialog",
    isOpen: !isMobile,
    onClose: onClose,
    shouldClose: undefined,
    documentSurface: context.shadowRoot != null ? "injected" : "owned",
    portalContainer: context.shadowRoot,
  });
  if (isMobile && typeof document !== "undefined") {
    return (
      <MobileBottomSheetPortal
        portalContainer={context.shadowRoot ?? document.body}
        documentSurface={context.shadowRoot != null ? "injected" : "owned"}
        title="Supported Content"
        ariaLabel="Supported content"
        contentVariant="content"
        bodyPadding="default"
        onClose={onClose}
      >
        <SupportedContentPills />
      </MobileBottomSheetPortal>
    );
  }
  return (
    <Dialog {...dialogOverlay.rootProps} {...dialogOverlay.modalProps}>
      <DialogPopup
        {...dialogOverlay.popupProps}
        {...dialogOverlay.focusProps}
        portalProps={dialogOverlay.portalProps}
        aria-label={"Supported content"}
        showCloseButton={false}
      >
        <DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <DialogTitle id="supported-content-title">
              Supported Content
            </DialogTitle>
            <Button
              onClick={onClose}
              aria-label="Close"
              variant="ghost"
              size="icon-sm"
            >
              <XIcon />
            </Button>
          </div>
        </DialogHeader>
        <DialogPanel>
          <SupportedContentPills />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
