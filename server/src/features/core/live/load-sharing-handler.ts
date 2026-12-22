type SharingFunctionName =
  | "create-shared-search-scope"
  | "ensure-shared-library-entry-link"
  | "create-shared-library-entry-invite"
  | "claim-shared-resource-invite"
  | "resolve-shared-invite"
  | "execute-shared-search"
  | "get-shared-resource"
  | "get-shared-search-scope"
  | "list-shared-library-entry-links"
  | "list-shared-note-sources-for-content"
  | "list-shared-resource-grants"
  | "list-shared-search-links"
  | "list-visited-shared-search-links"
  | "delete-shared-search-link"
  | "delete-shared-library-entry-link"
  | "delete-shared-resource-grant"
  | "update-shared-search-link-metadata"
  | "update-shared-library-entry-link-metadata"
  | "update-shared-library-entry-link-permission"
  | "delete-visited-shared-search-link"
  | "update-visited-shared-search-link-alias";

/** The handlers of the sharing functions, loaded when one is called. */
export async function loadSharingHandler(name: SharingFunctionName) {
  switch (name) {
    case "create-shared-search-scope": {
      const module =
        await import("../../sharing/handlers/create-shared-search-scope.js");
      return module.createSharedSearchScope;
    }
    case "ensure-shared-library-entry-link": {
      const module =
        await import("../../sharing/handlers/ensure-shared-library-entry-link.js");
      return module.ensureSharedLibraryEntryLink;
    }
    case "create-shared-library-entry-invite": {
      const module =
        await import("../../sharing/handlers/create-shared-library-entry-invite.js");
      return module.createSharedLibraryEntryInvite;
    }
    case "claim-shared-resource-invite": {
      const module =
        await import("../../sharing/handlers/claim-shared-resource-invite.js");
      return module.claimSharedResourceInvite;
    }
    case "resolve-shared-invite": {
      const module =
        await import("../../sharing/handlers/resolve-shared-invite.js");
      return module.resolveSharedInvite;
    }
    case "execute-shared-search": {
      const module =
        await import("../../sharing/handlers/execute-shared-search.js");
      return module.executeSharedSearch;
    }
    case "get-shared-resource": {
      const module =
        await import("../../sharing/handlers/get-shared-resource.js");
      return module.getSharedResource;
    }
    case "get-shared-search-scope": {
      const module =
        await import("../../sharing/handlers/get-shared-search-scope.js");
      return module.getSharedSearchScope;
    }
    case "list-shared-library-entry-links": {
      const module =
        await import("../../sharing/handlers/list-shared-library-entry-links.js");
      return module.listSharedLibraryEntryLinks;
    }
    case "list-shared-note-sources-for-content": {
      const module =
        await import("../../sharing/handlers/list-shared-note-sources-for-content.js");
      return module.listSharedNoteSourcesForContent;
    }
    case "list-shared-resource-grants": {
      const module =
        await import("../../sharing/handlers/list-shared-resource-grants.js");
      return module.listSharedResourceGrants;
    }
    case "list-shared-search-links": {
      const module =
        await import("../../sharing/handlers/list-shared-search-links.js");
      return module.listSharedSearchLinks;
    }
    case "list-visited-shared-search-links": {
      const module =
        await import("../../sharing/handlers/list-visited-shared-search-links.js");
      return module.listVisitedSharedSearchLinks;
    }
    case "delete-shared-search-link": {
      const module =
        await import("../../sharing/handlers/delete-shared-search-link.js");
      return module.deleteSharedSearchLink;
    }
    case "delete-shared-library-entry-link": {
      const module =
        await import("../../sharing/handlers/delete-shared-library-entry-link.js");
      return module.deleteSharedLibraryEntryLink;
    }
    case "delete-shared-resource-grant": {
      const module =
        await import("../../sharing/handlers/delete-shared-resource-grant.js");
      return module.deleteSharedResourceGrant;
    }
    case "update-shared-search-link-metadata": {
      const module =
        await import("../../sharing/handlers/update-shared-search-link-metadata.js");
      return module.updateSharedSearchLinkMetadata;
    }
    case "update-shared-library-entry-link-metadata": {
      const module =
        await import("../../sharing/handlers/update-shared-library-entry-link-metadata.js");
      return module.updateSharedLibraryEntryLinkMetadata;
    }
    case "update-shared-library-entry-link-permission": {
      const module =
        await import("../../sharing/handlers/update-shared-library-entry-link-permission.js");
      return module.updateSharedLibraryEntryLinkPermission;
    }
    case "delete-visited-shared-search-link": {
      const module =
        await import("../../sharing/handlers/delete-visited-shared-search-link.js");
      return module.deleteVisitedSharedSearchLink;
    }
    case "update-visited-shared-search-link-alias": {
      const module =
        await import("../../sharing/handlers/update-visited-shared-search-link-alias.js");
      return module.updateVisitedSharedSearchLinkAlias;
    }
  }
}
