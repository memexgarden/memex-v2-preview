// The saved screen of the mobile app: a small page of its own, so a share
// opens it without loading the dashboard. The app shows it in a WebView and
// talks to it through MobileSavedPageNativeBridgeService.
import "@/features/core/ui/app.css";
import "@/features/ui-theme/fonts.css";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import ReactDOM from "react-dom/client";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import { MobileSavedPage } from "@/features/mobile-saved-page/ui";
import { MobileSavedPageNativeBridgeService } from "@/features/mobile-saved-page/services/mobile-saved-page-native-bridge-service";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { getPublicWebApp } from "./public-frontend-app";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("The saved screen has no root element.");
}
const bridge = new MobileSavedPageNativeBridgeService({
  window,
  logger: new ConsoleLoggerService({ minLevel: "debug" }),
});

ReactDOM.createRoot(rootElement).render(
  <OverlayEnvironmentProvider anchor={rootElement}>
    <FrontendAppProvider app={getPublicWebApp()}>
      <MobileSavedPage bridge={bridge} themeProvider={ThemeProvider} />
    </FrontendAppProvider>
  </OverlayEnvironmentProvider>,
);
