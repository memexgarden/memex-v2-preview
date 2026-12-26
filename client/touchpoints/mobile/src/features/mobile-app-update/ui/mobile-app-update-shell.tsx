import { useEffect, type ComponentProps, type ReactNode } from "react";

import {
  PrimaryAction,
  PrimaryActionText,
} from "~/features/core/ui/primary-action";
import {
  nativeSpace,
  nativeText,
  useNativeTokens,
} from "~/features/core/ui/tokens";
import {
  ActivityIndicator,
  Animated,
  Image,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useAppContext } from "~/features/core/ui/native-app-context";
import { useNativeLogic } from "~/features/core/logic/use-native-logic";
import {
  MobileAppUpdateLogic,
  type MobileAppUpdateLogicDependencies,
} from "./mobile-app-update-logic";
import { MobileUpdateIntroLogic } from "./mobile-update-intro-logic";
import { useSystemColorScheme } from "~/features/core/ui/use-system-color-scheme";
import { useExpoUpdatesSnapshot } from "./use-expo-updates-snapshot";
import { deriveMobileAppUpdateViewState } from "./view-state";
import memexLogoImage from "../../../../assets/images/memex_logo.png";

interface MobileAppUpdateShellProps {
  renderContent: (shell: {
    isMobileShellReady: boolean;
    markInitialScreenReady: () => void;
  }) => ReactNode;
}

/** The update Logic runs above `SafeAreaProvider`, which mounts its children only after it has the insets. */
export function MobileAppUpdateShell({
  renderContent,
}: MobileAppUpdateShellProps) {
  const tokens = useNativeTokens();

  const { background, services, globalLogic, globalState } = useAppContext();
  const systemColorScheme = useSystemColorScheme(services.appLifecycle);
  const updates = useExpoUpdatesSnapshot(services.expoUpdates);
  const { logic: updateIntroLogic } = useNativeLogic({
    LogicClass: MobileUpdateIntroLogic,
    deps: {},
  });
  const mobileShellBackground = tokens.background;
  const isPresentationReady = globalState.hasLoadedStoredColorTheme;
  const updateLogicDependencies: MobileAppUpdateLogicDependencies = {
    background,
    services,
    updates,
    isPresentationReady,
    mobileShellBackground,
    updateSpinnerColor: tokens.foreground,
    systemColorScheme,
    onSystemColorSchemeChanged: globalLogic.applySystemColorScheme,
  };
  const { services: updateServices, ...updateLogicProps } =
    updateLogicDependencies;
  const { logic: updateLogic, state: updateState } = useNativeLogic({
    LogicClass: MobileAppUpdateLogic,
    deps: { services: updateServices },
    inputs: updateLogicProps,
  });

  const updateViewState = deriveMobileAppUpdateViewState(
    updateState,
    updateLogicDependencies,
  );
  const nativeAppUpdateStoreName =
    updateState.nativeAppUpdate?.platform === "ios"
      ? "App Store"
      : "Play Store";
  const updateOverlayTitle = updateViewState.hasNativeAppUpdateAvailable
    ? "App Update Required"
    : "New Update Available";
  const updateOverlaySubtitle = updateViewState.hasNativeAppUpdateAvailable
    ? `Install the latest version from the ${nativeAppUpdateStoreName}`
    : "Only needs a quick refresh";
  const updateOverlayButtonText = updateViewState.hasNativeAppUpdateAvailable
    ? updateState.openNativeStoreState === "running"
      ? "Opening..."
      : "Update App"
    : updateViewState.isReloadAppButtonLoading
      ? "Reloading..."
      : "Reload App";
  const mobileUpdateIntroAnimationStyles =
    updateIntroLogic.updateIntroAnimationValues.map((animationValue) => ({
      opacity: animationValue,
      transform: [
        {
          translateY: animationValue.interpolate({
            inputRange: [0, 1],
            outputRange: [18, 0],
          }),
        },
      ],
    }));

  // Effect: native Animated intro animation of the update overlay, started and stopped with its visibility.
  useEffect(
    () =>
      updateIntroLogic.createUpdateIntroAnimation(
        updateViewState.shouldShowUpdateOverlay,
      ),
    [updateIntroLogic, updateViewState.shouldShowUpdateOverlay],
  );

  return (
    <SafeAreaProvider
      style={{ flex: 1, backgroundColor: mobileShellBackground }}
    >
      <View style={{ flex: 1, backgroundColor: mobileShellBackground }}>
        {renderContent({
          isMobileShellReady: updateViewState.isMobileShellReady,
          markInitialScreenReady: updateLogic.markInitialScreenReady,
        })}
        {updateViewState.shouldShowUpdateOverlay ? (
          <MobileUpdateAvailableOverlay
            $backgroundColor={tokens.background}
            accessibilityViewIsModal
          >
            <MobileUpdateAvailablePanel>
              <MobileUpdateAnimatedItem
                style={mobileUpdateIntroAnimationStyles[0]}
              >
                <MobileUpdateMemexLogo source={memexLogoImage} />
              </MobileUpdateAnimatedItem>
              <MobileUpdateAnimatedItem
                style={[mobileUpdateIntroAnimationStyles[1], { marginTop: 8 }]}
              >
                <MobileUpdateAvailableTitle $textColor={tokens.foreground}>
                  {updateOverlayTitle}
                </MobileUpdateAvailableTitle>
              </MobileUpdateAnimatedItem>
              <MobileUpdateAnimatedItem
                style={mobileUpdateIntroAnimationStyles[2]}
              >
                <MobileUpdateAvailableSubtitle
                  $textColor={tokens.mutedForeground}
                >
                  {updateOverlaySubtitle}
                </MobileUpdateAvailableSubtitle>
              </MobileUpdateAnimatedItem>
            </MobileUpdateAvailablePanel>
            <MobileUpdateBottomAction>
              <MobileUpdateReloadButton
                $backgroundColor={tokens.foreground}
                $isDisabled={updateViewState.isReloadAppButtonLoading}
                accessibilityRole="button"
                accessibilityState={{
                  busy: updateViewState.isReloadAppButtonLoading,
                  disabled: updateViewState.isReloadAppButtonLoading,
                }}
                disabled={updateViewState.isReloadAppButtonLoading}
                onPress={
                  updateViewState.hasNativeAppUpdateAvailable
                    ? updateLogic.openNativeAppUpdateStore
                    : updateLogic.reloadFetchedUpdate
                }
              >
                {updateViewState.isReloadAppButtonLoading ? (
                  <ActivityIndicator color={tokens.background} size="small" />
                ) : null}
                <MobileUpdateReloadButtonText $textColor={tokens.background}>
                  {updateOverlayButtonText}
                </MobileUpdateReloadButtonText>
              </MobileUpdateReloadButton>
            </MobileUpdateBottomAction>
          </MobileUpdateAvailableOverlay>
        ) : null}
      </View>
    </SafeAreaProvider>
  );
}

const MobileUpdateAvailableOverlay = (
  props: ComponentProps<typeof View> & {
    $backgroundColor: string;
  },
) => {
  const { $backgroundColor: _backgroundColor, style, ...rest } = props;
  const tokens = useNativeTokens();
  return (
    <View
      {...rest}
      style={[
        styles.updateOverlay,
        { backgroundColor: tokens.background },
        style,
      ]}
    />
  );
};

const MobileUpdateAvailablePanel = (
  props: ComponentProps<typeof View> & {},
) => {
  const { style, ...rest } = props;
  return <View {...rest} style={[styles.updatePanel, style]} />;
};

const MobileUpdateAnimatedItem = (
  props: ComponentProps<typeof Animated.View> & {},
) => {
  const { style, ...rest } = props;
  return <Animated.View {...rest} style={[styles.itemsCenter, style]} />;
};

const MobileUpdateMemexLogo = (props: ComponentProps<typeof Image> & {}) => {
  const { style, ...rest } = props;
  return <Image {...rest} style={[styles.updateLogo, style]} />;
};

const MobileUpdateBottomAction = (props: ComponentProps<typeof View> & {}) => {
  const { style, ...rest } = props;
  return <View {...rest} style={[styles.updateBottomAction, style]} />;
};

const MobileUpdateAvailableTitle = (
  props: ComponentProps<typeof Text> & {
    $textColor: string;
  },
) => {
  const { $textColor: _textColor, style, ...rest } = props;
  const tokens = useNativeTokens();
  return (
    <Text
      {...rest}
      style={[styles.updateTitle, { color: tokens.foreground }, style]}
    />
  );
};

const MobileUpdateAvailableSubtitle = (
  props: ComponentProps<typeof Text> & { $textColor: string },
) => {
  const { $textColor: _textColor, style, ...rest } = props;
  const tokens = useNativeTokens();
  return (
    <Text
      {...rest}
      style={[styles.updateSubtitle, { color: tokens.mutedForeground }, style]}
    />
  );
};

const MobileUpdateReloadButton = (
  props: ComponentProps<typeof PrimaryAction> & {
    $backgroundColor: string;
    $isDisabled: boolean;
  },
) => {
  const {
    $backgroundColor: _backgroundColor,
    $isDisabled: _isDisabled,
    style,
    ...rest
  } = props;
  return (
    <PrimaryAction
      {...rest}
      style={(state) => [
        styles.updateReloadButton,
        { opacity: props.$isDisabled ? 0.7 : 1 },
        typeof style === "function" ? style(state) : style,
      ]}
    />
  );
};

const MobileUpdateReloadButtonText = (
  props: ComponentProps<typeof PrimaryActionText> & {
    $textColor: string;
  },
) => {
  const { $textColor: _textColor, style, ...rest } = props;
  return (
    <PrimaryActionText
      {...rest}
      style={[styles.updateReloadButtonText, style]}
    />
  );
};

const styles = StyleSheet.create({
  updateOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 120,
    alignItems: "center",
    justifyContent: "center",
    padding: nativeSpace(6),
  },
  updatePanel: {
    alignItems: "center",
    width: "100%",
    maxWidth: 380,
    gap: 14,
  },
  itemsCenter: { alignItems: "center" },
  updateLogo: { width: 47, height: 54 },
  updateBottomAction: {
    position: "absolute",
    right: nativeSpace(6),
    bottom: nativeSpace(10),
    left: nativeSpace(6),
    alignItems: "center",
  },
  updateTitle: { ...nativeText["3xl"] },
  updateSubtitle: { ...nativeText.lg, textAlign: "center" },
  updateReloadButton: {
    width: "100%",
    maxWidth: 380,
    minHeight: 52,
    gap: 8,
    paddingHorizontal: 18,
  },
  updateReloadButtonText: { ...nativeText.base },
});
