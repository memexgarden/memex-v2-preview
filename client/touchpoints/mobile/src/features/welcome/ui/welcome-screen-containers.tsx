import type { ComponentProps } from "react";
import * as Native from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNativeTokens } from "~/features/core/ui/tokens";

export const RootContainer = (
  props: ComponentProps<typeof Native.View> & {
    $backgroundColor: string;
  },
) => {
  const { $backgroundColor: _backgroundColor, style, ...rest } = props;
  const tokens = useNativeTokens();
  return (
    <Native.View
      {...rest}
      style={[styles.flex1, { backgroundColor: tokens.background }, style]}
    />
  );
};

export const SafeAreaContainer = (
  props: ComponentProps<typeof SafeAreaView> & {
    $backgroundColor: string;
  },
) => {
  const { $backgroundColor: _backgroundColor, style, ...rest } = props;
  const tokens = useNativeTokens();
  return (
    <SafeAreaView
      {...rest}
      style={[styles.flex1, { backgroundColor: tokens.background }, style]}
    />
  );
};

// The web views reach the bottom of the screen, so bottom sheets do too.
export const WebViewStackContainer = (
  props: ComponentProps<typeof Native.View>,
) => {
  const { style, ...rest } = props;
  return (
    <Native.View
      {...rest}
      style={[
        {
          position: "relative",
          flex: 1,
          overflow: "hidden",
        },
        style,
      ]}
    />
  );
};

export function hiddenWebViewProps(hidden: boolean) {
  return {
    accessibilityElementsHidden: hidden,
    importantForAccessibility: hidden
      ? ("no-hide-descendants" as const)
      : ("auto" as const),
  };
}

export const MainWebViewLayer = (
  props: ComponentProps<typeof Native.View> & {
    // Android does not rebuild a WebView's accessibility tree after its
    // parent was hidden, so hide the parent only when nothing returns to it.
    hidden: boolean;
    backgroundColor: string;
    paddingBottom: number;
  },
) => {
  const { hidden, backgroundColor, paddingBottom, style, ...rest } = props;
  return (
    <Native.View
      {...rest}
      {...hiddenWebViewProps(hidden)}
      style={[styles.flex1, { backgroundColor, paddingBottom }, style]}
    />
  );
};

export const ChildWebViewLayer = (
  props: ComponentProps<typeof Native.View>,
) => {
  const { style, ...rest } = props;
  return (
    <Native.View
      {...rest}
      style={[
        {
          position: "absolute",
          zIndex: 10,
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        },
        style,
      ]}
    />
  );
};

const styles = Native.StyleSheet.create({
  flex1: { flex: 1 },
});
