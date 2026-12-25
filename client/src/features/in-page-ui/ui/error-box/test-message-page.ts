import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, onTestFinished } from "vitest";

const BROWSER_START_TIMEOUT_MS = 120_000;
const ORIGIN = "https://messages.test";
export const MESSAGE_TEST_TIMEOUT_MS = 20_000;
export const DEVICES = [
  { width: 1280, height: 720, isPhone: false },
  { width: 390, height: 844, isPhone: true },
];

let browser: Browser;
let html: string;

// The real UI and background. The page has no network, so no server answers.
const PAGE = `
  import { createElement as h, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { setupCoreBackgroundModules } from "@/features/core/live/background-worker/core-modules";
  import { getApiUrl, getDatabaseClient, getFunctionsUrl, getPublishableKey } from "@/features/core/live/setup/database-client";
  import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
  import { setupStorage } from "@/features/core/live/storage";
  import { createDatabaseService } from "@/features/core/live/storage/database-service";
  import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
  import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
  import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
  import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
  import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
  import { ExtUIContextProvider } from "@/features/core/live/ui/context-provider";
  import { ConfirmationDialogView } from "@/features/core/ui/components/confirmation-dialog";
  import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
  import { Dialog, DialogPopup, DialogTitle, useResponsiveDialog } from "@/features/core/ui/components/responsive-dialog";
  import { toastManager } from "@/features/core/ui/coss/toast";
  import { ResponsiveToastProvider } from "@/features/core/ui/components/responsive-toast-provider";
  import { MemexEditor } from "@/features/editor/ui";
  import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
  import { createRpcClient, createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
  import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
  import { ErrorBox } from "./index";

  const runtimeConfig = createAppRuntimeConfig();
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: runtimeConfig.publicOrigin });
  const rpcTransport = new DirectRpcTransport();
  const imageIdAnswer = Promise.withResolvers();
  globalThis.isImageIdRequested = false;
  const { call } = rpcTransport;
  rpcTransport.call = (moduleName, methodName, ...rest) => {
    const answer = call(moduleName, methodName, ...rest);
    if (methodName !== "generateContentId") return answer;
    globalThis.isImageIdRequested = true;
    return imageIdAnswer.promise.then(() => answer);
  };
  const db = getDatabaseClient();
  const backgroundDeps = {
    contentScriptRpcClient: createRpcClient(rpcTransport),
    optionsScriptRpcClient: createRpcClient(rpcTransport),
    webExtAPIs,
  };
  const backgroundModules = setupCoreBackgroundModules({
    ...backgroundDeps,
    services: setupBackgroundTestServices({
      ...backgroundDeps,
      db, getPublishableKey, getApiUrl, getFunctionsUrl,
    }),
    storage: setupStorage({ database: createDatabaseService(db) }),
  });
  backgroundModules.errorHandling.attachErrorListener();
  createRpcServer(rpcTransport, backgroundModules);
  const bgModules = createRpcClient(rpcTransport);
  const services = setupContentScriptTestServices({
    webExtAPIs, window, document, runtimeConfig, bgModules,
  });
  const globalLogic = new OptionsScriptGlobalUILogic({
    services, bgModules, rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: { closeTab: () => {} },
  });
  const { events } = globalLogic;

  function RenameDialog({ isOpen, onClose }) {
    const dialog = useResponsiveDialog({ isOpen, onClose });
    return h(Dialog, dialog.rootProps,
      h(DialogPopup, dialog.popupProps, h(DialogTitle, null, "Rename view")));
  }
  function Page() {
    const [open, setOpen] = useState(null);
    const onClose = () => setOpen(null);
    return h("main", null,
      ["Rename view", "Delete view", "Note editor"].map((name) =>
        h("button", { key: name, onClick: () => setOpen(name) }, "Open " + name)),
      h("button", { onClick: onClose }, "Close"),
      open === "Note editor" && h(MemexEditor, {
        editorId: "note", context: "notes", onConfirm: onClose, onCancel: onClose,
      }),
      h(RenameDialog, { isOpen: open === "Rename view", onClose }),
      h(ConfirmationDialogView, {
        open: open === "Delete view", title: "Delete view", onConfirm: onClose, onCancel: onClose,
      }),
      h(ResponsiveToastProvider, { isAboveOverlays: true }, h(ErrorBox)));
  }
  const root = document.querySelector("#root");
  createRoot(root).render(
    h(OverlayEnvironmentProvider, { anchor: root },
      h(ExtUIContextProvider, {
        services, bgModules, events, globalLogic,
        lifecycle: "external", uiCapabilities: createAppUICapabilities(),
      }, h(Page))));
  Object.assign(globalThis, {
    showMessage: (message, options) =>
      events.emitDetached({ type: "showError", errorCategory: "red", message, ...options }),
    showNotice: (title) => toastManager.add({ type: "error", title, timeout: 0 }),
    setAccount: (id) => globalLogic.acceptAuthenticatedUser(id ? { id } : null),
    answerImageId: () => imageIdAnswer.resolve(),
  });
`;

beforeAll(async () => {
  const src = new URL("../../../../", import.meta.url).pathname;
  const bundle = await build({
    stdin: { resolveDir: import.meta.dirname, contents: PAGE },
    tsconfig: `${src}../tsconfig.json`,
    define: {
      "import.meta.env": JSON.stringify({
        VITE_MEMEX_PUBLIC_ORIGIN: ORIGIN,
        VITE_MEMEX_PUBLISHABLE_KEY: "offline",
      }),
      "process.env.NODE_ENV": '"production"',
      "process.env": "{}",
    },
    loader: { ".css": "empty", ".svg": "text", ".png": "empty" },
    jsx: "automatic",
    bundle: true,
    minify: true,
    write: false,
    logLevel: "error",
  });
  const ui = `${src}features/core/ui/`;
  const styles = await compile(`@import "./theme.css";`, {
    base: ui,
    onDependency: () => {},
  });
  const classNames = new Scanner({
    sources: ["coss", "registry/toast", "components"].map((folder) => ({
      base: ui + folder,
      pattern: "**/*",
      negated: false,
    })),
  }).scan();
  const script = bundle.outputFiles[0].text.replaceAll(
    "</script",
    "<\\/script",
  );
  html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>${styles.build(classNames)}</style><div id="root"></div><script>${script}</script>`;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
}, BROWSER_START_TIMEOUT_MS);
afterAll(() => browser?.close());

export async function openMessagePage({
  width,
  height,
  isPhone,
}: (typeof DEVICES)[number]) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: isPhone,
    hasTouch: isPhone,
  });
  onTestFinished(() => context.close());
  context.setDefaultTimeout(5_000);
  await context.route("**/*", (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({ contentType: "text/html", body: html })
      : route.abort(),
  );
  const page = await context.newPage();
  await page.goto(ORIGIN);
  return page;
}
