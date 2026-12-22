import {
  createLazyUIModule,
  lazyAnnotationEditor,
  lazyAnnotationVoiceInput,
  lazyEditorVoiceInput,
  lazyTagPicker,
} from "./lazy-ui-modules";

type ShareDisplayNameGateModule =
  typeof import("@/features/app-runtime/ui/share-display-name-gate");
type SearchContainerModule =
  typeof import("@/features/search/ui/search-container");
type NotesListModule = typeof import("@/features/notes-list/ui");
type AgentPluginSetupModule =
  typeof import("@/features/app-runtime/ui/agent-plugin-setup");
type CreditPricesModule =
  typeof import("@/features/entitlements/ui/credit-price-table");
type SelfHostingAdminPageModule =
  typeof import("@/features/self-hosting/ui/admin-page");
type ServerUpdateNoticeModule =
  typeof import("@/features/self-hosting/ui/server-update-notice");

// The lazy modules that only the full app shows. `ui-capabilities.tsx` imports
// `lazy-ui-modules.ts`, so each runtime contains the entries of that file. The
// viewer content runtime is one file and would also contain their code.

/** The full search surface, also shown as a reference picker in a composer. */
export const lazySearchContainer = createLazyUIModule<SearchContainerModule>(
  "search/ui/search-container/index.tsx",
  () =>
    // Its annotation cards open the annotation editor with its voice input,
    // so all load together.
    Promise.all([
      import("@/features/search/ui/search-container"),
      lazyAnnotationEditor.load(),
      lazyAnnotationVoiceInput.load(),
    ]).then(([module]) => module),
);

/** The dialog that asks for a display name before a share. */
export const lazyShareDisplayNameGate =
  createLazyUIModule<ShareDisplayNameGateModule>(
    "app-runtime/ui/share-display-name-gate/index.tsx",
    () => import("@/features/app-runtime/ui/share-display-name-gate"),
  );

/** The notes of a content entity. */
export const lazyNotesList = createLazyUIModule<NotesListModule>(
  "notes-list/ui/index.tsx",
  () =>
    // The list shows these with its first frame or on a click, so all load
    // together.
    Promise.all([
      import("@/features/notes-list/ui"),
      lazyTagPicker.load(),
      lazyAnnotationEditor.load(),
      lazyShareDisplayNameGate.load(),
      lazyEditorVoiceInput.load(),
    ]).then(([module]) => module),
);

/** The setup of an AI agent plugin. */
export const lazyAgentPluginSetup = createLazyUIModule<AgentPluginSetupModule>(
  "app-runtime/ui/agent-plugin-setup.tsx",
  () => import("@/features/app-runtime/ui/agent-plugin-setup"),
);

/** The credit price of each kind of item. */
export const lazyCreditPrices = createLazyUIModule<CreditPricesModule>(
  "entitlements/ui/credit-price-table.tsx",
  () => import("@/features/entitlements/ui/credit-price-table"),
);

/** The admin page of a self-hosted server, shown in the settings. */
export const lazySelfHostingAdminPage =
  createLazyUIModule<SelfHostingAdminPageModule>(
    "self-hosting/ui/admin-page.tsx",
    () =>
      // The page shows the credit prices, so both load together.
      Promise.all([
        import("@/features/self-hosting/ui/admin-page"),
        lazyCreditPrices.load(),
      ]).then(([module]) => module),
  );

/** The notice of the in-page sidebar about a server that is too old. */
export const lazyServerUpdateNotice =
  createLazyUIModule<ServerUpdateNoticeModule>(
    "self-hosting/ui/server-update-notice.tsx",
    () => import("@/features/self-hosting/ui/server-update-notice"),
  );
