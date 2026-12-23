import type { ImgHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import type { App } from "@/features/core/types";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { ExtUIContext } from "@/features/core/live/ui/context-provider";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

const ResolvedImage = ({
  alt,
  ...props
}: ImgHTMLAttributes<HTMLImageElement>) => (
  <img data-resolved-image="true" {...props} alt={alt ?? ""} />
);

/** Only what the first render of card content reads. */
export const testCardRuntime = {
  services: {},
  bgModules: {},
  globalState: { contentEntities: {}, referencesByContentEntityId: {} },
  uiCapabilities: {
    imageSupport: {
      ResolvedImage,
    },
  },
} as unknown as ExtUIContextType;

/**
 * The HTML of the first render, one element per line so that a difference is
 * easy to find. Leaves out what does not describe the content: the test ids
 * that the build makes from line numbers, React's image preloads and the
 * shapes inside an icon.
 */
export const renderMarkup = (
  node: ReactNode,
  runtime: ExtUIContextType = testCardRuntime,
): string =>
  renderToStaticMarkup(
    <FrontendAppProvider app={{ services: {} } as App}>
      <ThemeProvider theme="light">
        <ExtUIContext.Provider value={runtime}>{node}</ExtUIContext.Provider>
      </ThemeProvider>
    </FrontendAppProvider>,
  )
    .replaceAll(/ data-testid="ui-client-src-[^"]*"/g, "")
    .replaceAll(/<link rel="preload"[^>]*>/g, "")
    .replaceAll(
      /<svg[^>]*( width="[^"]*")[^>]*( class="[^"]*")[^>]*>.*?<\/svg>/g,
      "<svg$1$2/>",
    )
    .replaceAll("><", ">\n<");
