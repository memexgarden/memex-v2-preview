// The browser scenarios that each pull request runs, each with the risk that
// it covers. They run against the built app and an empty backend without a
// provider key. The full suite is `pnpm run test:e2e:full`.
//
// Add a scenario only when it passes without a key. A scenario that needs an
// answer from a live provider stays in the full suite.
const scenarios = [
  {
    name: "auth/reject-unrequested-sign-in-callback",
    reason: "a sign-in that the user did not start is refused",
  },
  { name: "auth/sign-up", reason: "a new user can create an account" },
  {
    name: "auth/signed-out-gate",
    reason: "a signed-out visitor does not see the library",
  },
  {
    name: "content-viewer/save-local-pdf",
    reason: "a PDF is saved one time and opens again, with its highlight",
  },
  {
    name: "save-outbox/import-urls-in-two-tabs",
    reason: "a reload during an import loses no result",
  },
  {
    name: "search/find-saved-page-by-text",
    reason: "text search finds a saved page, and only for its owner",
  },
  {
    name: "search/cut-search-stream",
    reason: "a search that breaks off shows an error, not an empty library",
  },
  {
    name: "search/failed-delete",
    reason: "a page whose delete fails comes back",
  },
  {
    name: "annotations/page-notes",
    reason: "a note is added, edited and deleted, also after a reload",
  },
  {
    name: "annotations/edit-note-after-failed-save",
    reason: "a queued save does not overwrite the newer text of a note",
  },
  {
    name: "sharing/share-view-link",
    reason: "a link opens a shared view, and a revoked link does not",
  },
  {
    name: "sharing/claim-invite-link",
    reason: "an invite without a valid key opens nothing",
  },
  {
    name: "sharing/keyless-view-access",
    reason: "a visitor without an account reads a view that is open to all",
  },
  { name: "help/account-menu", reason: "the account menu opens" },
  { name: "settings/appearance", reason: "a changed setting is kept" },
  { name: "ui-theme/theme-switch", reason: "the theme changes" },
];

export const browserScenarios = scenarios.map(({ name, reason }) => ({
  file: `testing/e2e/scenarios/${name}.e2e.ts`,
  reason,
}));
