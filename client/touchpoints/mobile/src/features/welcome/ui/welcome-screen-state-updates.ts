import { getMobileContentScriptSourceKey } from "../utils/content-script-injection-scripts";
import type {
  StateUpdate,
  WelcomeScreenState,
  WelcomeScreenStateAccess,
} from "./welcome-screen-state";

export const resolveStateUpdate = <T>(current: T, value: StateUpdate<T>): T => {
  return typeof value === "function"
    ? (value as (current: T) => T)(current)
    : value;
};
const setResolvedStateValue = <Key extends keyof WelcomeScreenState>(
  access: WelcomeScreenStateAccess,
  key: Key,
  value: StateUpdate<WelcomeScreenState[Key]>,
) => {
  const nextValue = resolveStateUpdate(access.getState()[key], value);
  if (Object.is(access.getState()[key], nextValue)) {
    return;
  }
  access.setState({
    [key]: nextValue,
  } as Partial<WelcomeScreenState>);
};
export const setOAuthOverlayState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["oauthOverlayState"]>,
) => {
  access.setState({
    oauthOverlayState: resolveStateUpdate(
      access.getState().oauthOverlayState,
      value,
    ),
  });
};
export const setImageFullscreenState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["imageFullscreenState"]>,
) => {
  access.setState({
    imageFullscreenState: resolveStateUpdate(
      access.getState().imageFullscreenState,
      value,
    ),
  });
};
export const setCurrentWebViewUrl = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["currentWebViewUrl"]>,
) => {
  setResolvedStateValue(access, "currentWebViewUrl", value);
};
export const setMobileContentScriptSource = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["mobileContentScriptSource"]>,
) => {
  const source = resolveStateUpdate(
    access.getState().mobileContentScriptSource,
    value,
  );
  if (source === access.getState().mobileContentScriptSource) {
    return;
  }
  // The only place that hashes the source: the key is kept next to it.
  access.setState({
    mobileContentScriptSource: source,
    mobileContentScriptSourceKey: getMobileContentScriptSourceKey(source),
  });
};
export const setMobileContentScriptManifestRuntimeVersion = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<
    WelcomeScreenState["mobileContentScriptManifestRuntimeVersion"]
  >,
) => {
  setResolvedStateValue(
    access,
    "mobileContentScriptManifestRuntimeVersion",
    value,
  );
};
export const setMainWebViewError = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["mainWebViewError"]>,
) => {
  access.setState({
    mainWebViewError: resolveStateUpdate(
      access.getState().mainWebViewError,
      value,
    ),
  });
};
export const setPendingSharedSaveUrl = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["pendingSharedSaveUrl"]>,
) => {
  access.setState({
    pendingSharedSaveUrl: resolveStateUpdate(
      access.getState().pendingSharedSaveUrl,
      value,
    ),
  });
};
export const setNativeShareSavePageLoadingState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["nativeShareSavePageLoadingState"]>,
) => {
  access.setState({
    nativeShareSavePageLoadingState: resolveStateUpdate(
      access.getState().nativeShareSavePageLoadingState,
      value,
    ),
  });
};
export const setChildRuntimeErrorMessage = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["childRuntimeErrorMessage"]>,
) => {
  access.setState({
    childRuntimeErrorMessage: resolveStateUpdate(
      access.getState().childRuntimeErrorMessage,
      value,
    ),
  });
};
export const setSaveUrlRequestFailureState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["saveUrlRequestFailureState"]>,
) => {
  access.setState({
    saveUrlRequestFailureState: resolveStateUpdate(
      access.getState().saveUrlRequestFailureState,
      value,
    ),
  });
};
export const setSaveUrlSentPillState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["saveUrlSentPillState"]>,
) => {
  access.setState({
    saveUrlSentPillState: resolveStateUpdate(
      access.getState().saveUrlSentPillState,
      value,
    ),
  });
};
export const setChildWebViewState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["childWebViewState"]>,
) => {
  access.setState({
    childWebViewState: resolveStateUpdate(
      access.getState().childWebViewState,
      value,
    ),
  });
};
export const setIsWebViewLoaded = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["isWebViewLoaded"]>,
) => {
  setResolvedStateValue(access, "isWebViewLoaded", value);
};
export const setIsMainWebViewLoading = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["isMainWebViewLoading"]>,
) => {
  setResolvedStateValue(access, "isMainWebViewLoading", value);
};
export const setHasResolvedInitialAuthState = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["hasResolvedInitialAuthState"]>,
) => {
  setResolvedStateValue(access, "hasResolvedInitialAuthState", value);
};
export const setMobileActionSidebarVisible = (
  access: WelcomeScreenStateAccess,
  value: StateUpdate<WelcomeScreenState["mobileActionSidebarVisible"]>,
) => {
  setResolvedStateValue(access, "mobileActionSidebarVisible", value);
};
