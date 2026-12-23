import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { cacheRead } from "@/features/core/utils/cache-read";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  GetSharedResourceOutput,
  ResolveSharedInviteOutput,
} from "@app/common/features/sharing/types";
import type { NavigateFunction } from "react-router-dom";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { classifySharedInviteError } from "../utils/shared-invite-error";
import type { ChatThreadEntity } from "@app/common/features/page-interactions/types";
import { getPreservedMobileViewerSearch } from "@/features/core/utils/open-in-viewer";
import {
  buildSharedAskPath,
  buildSharedReadPath,
  buildSharedViewPath,
} from "@app/common/features/core/utils/content/shared-link-url";

const SHARED_RESOURCE_INVITE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function appendParam(
  params: URLSearchParams,
  key: string,
  value?: string,
): void {
  if (value?.trim()) {
    params.set(key, value.trim());
  }
}
function getInviteTokenFromSearch(search: string): string | undefined {
  return new URLSearchParams(search).get("key")?.trim() || undefined;
}
function appendQueryString(path: string, queryString: string): string {
  if (!queryString) {
    return path;
  }
  return `${path}${path.includes("?") ? "&" : "?"}${queryString}`;
}
function buildDashboardSharedResourcePath(params: {
  sharedResourceId: string;
  search: string;
}): string {
  const preservedParams = new URLSearchParams(
    getPreservedMobileViewerSearch(params.search),
  );
  preservedParams.set("sharedResourceId", params.sharedResourceId);
  return `/dashboard?${preservedParams.toString()}`;
}
function buildDashboardChatThreadPath(params: {
  threadId: string;
  search: string;
}): string {
  const preservedParams = new URLSearchParams(
    getPreservedMobileViewerSearch(params.search),
  );
  preservedParams.set("threadId", params.threadId);
  const queryString = preservedParams.toString();
  return appendQueryString(
    buildSharedAskPath({
      threadContentEntityId: params.threadId,
      inviteToken: getInviteTokenFromSearch(params.search),
    }),
    queryString,
  );
}
function buildDashboardViewPath(params: {
  viewId: string;
  search: string;
}): string {
  const preservedParams = new URLSearchParams(
    getPreservedMobileViewerSearch(params.search),
  );
  const queryString = preservedParams.toString();
  return appendQueryString(
    buildSharedViewPath({
      viewId: params.viewId,
      inviteToken: getInviteTokenFromSearch(params.search),
    }),
    queryString,
  );
}
function buildViewerSharedPath(params: {
  sharedResourceId: string;
  libraryEntryId: string;
  search: string;
}): string {
  const preservedParams = new URLSearchParams(
    getPreservedMobileViewerSearch(params.search),
  );
  preservedParams.set("sharedResourceId", params.sharedResourceId);
  const queryString = preservedParams.toString();
  return appendQueryString(
    buildSharedReadPath({
      contentId: params.libraryEntryId,
      mode: "notes",
      inviteToken: getInviteTokenFromSearch(params.search),
    }),
    queryString,
  );
}
function buildSharedResourceInvitePath(params: {
  sharedResourceId: string;
  search: string;
}): string {
  const preservedParams = new URLSearchParams(
    getPreservedMobileViewerSearch(params.search),
  );
  appendParam(preservedParams, "sharedResourceId", params.sharedResourceId);
  const queryString = preservedParams.toString();
  return `/dashboard${queryString ? `?${queryString}` : ""}`;
}
function getSharedChatThreadEntity(
  resource: GetSharedResourceOutput,
): ChatThreadEntity | null {
  if (
    resource.resourceType !== "library_entry" ||
    resource.contentType !== "chatThread"
  ) {
    return null;
  }
  return (
    resource.entities.find(
      (entity): entity is ChatThreadEntity => entity.type === "chatThread",
    ) ?? null
  );
}
function buildSharedResourceOpenPath(params: {
  resource: GetSharedResourceOutput;
  search: string;
}): string {
  if (
    params.resource.resourceType === "library_entry" &&
    params.resource.contentType !== "chatThread"
  ) {
    return buildViewerSharedPath({
      sharedResourceId: params.resource.sharedResourceId,
      libraryEntryId: params.resource.libraryEntryId,
      search: params.search,
    });
  }
  if (
    params.resource.resourceType === "library_entry" &&
    params.resource.contentType === "chatThread"
  ) {
    const thread = getSharedChatThreadEntity(params.resource);
    if (thread) {
      return buildDashboardChatThreadPath({
        threadId: thread.id,
        search: params.search,
      });
    }
  }
  return buildDashboardSharedResourcePath({
    sharedResourceId: params.resource.sharedResourceId,
    search: params.search,
  });
}
function buildResolvedSharedInvitePath(params: {
  resolved: ResolveSharedInviteOutput;
  search: string;
  claimedSharedResourceId?: string;
}): string {
  if (params.resolved.kind === "shared_resource_invite") {
    if (!params.claimedSharedResourceId) {
      throw new Error("Claimed shared resource id is required");
    }
    return buildSharedResourceInvitePath({
      sharedResourceId: params.claimedSharedResourceId,
      search: params.search,
    });
  }
  if (
    params.resolved.resourceType === "library_entry" &&
    params.resolved.contentType === "chatThread"
  ) {
    return buildDashboardChatThreadPath({
      threadId: params.resolved.contentId,
      search: params.search,
    });
  }
  if (
    params.resolved.resourceType === "library_entry" &&
    params.resolved.contentType !== "chatThread"
  ) {
    return buildViewerSharedPath({
      sharedResourceId: params.resolved.sharedResourceId,
      libraryEntryId: params.resolved.libraryEntryId,
      search: params.search,
    });
  }
  if (params.resolved.resourceType === "view") {
    return buildDashboardViewPath({
      viewId: params.resolved.viewId,
      search: params.search,
    });
  }
  return buildDashboardSharedResourcePath({
    sharedResourceId: params.resolved.sharedResourceId,
    search: params.search,
  });
}
interface SharedInviteRouteLogicDependencies {
  key: string;
  pathname: string;
  searchString: string;
  auth: ExtUIContextType["bgModules"]["auth"];
  errorHandling: ExtUIContextType["bgModules"]["errorHandling"];
  search: ExtUIContextType["bgModules"]["search"];
  navigate: NavigateFunction;
  buildAuthRedirectPath: (params: {
    pathname: string;
    search: string;
  }) => string;
}

interface SharedInviteRouteLogicState {
  errorMessage: string | null;
}

export type SharedInviteRouteLogicDeps = Pick<
  SharedInviteRouteLogicDependencies,
  "auth" | "errorHandling"
>;
export type SharedInviteRouteLogicProps = Omit<
  SharedInviteRouteLogicDependencies,
  keyof SharedInviteRouteLogicDeps
>;

export class SharedInviteRouteLogic extends Logic<
  SharedInviteRouteLogicDeps & {
    initialInputs: SharedInviteRouteLogicProps;
  },
  SharedInviteRouteLogicState
> {
  private ready = false;

  private readonly inviteRequest = new LatestRequest(() => this.signal);

  constructor(
    deps: SharedInviteRouteLogicDeps & {
      initialInputs: SharedInviteRouteLogicProps;
    },
  ) {
    super({
      deps,
      initialState: { errorMessage: null },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.ready = true;
    this.resolveInvite();
  }

  protected onInputsChange(previous: SharedInviteRouteLogicProps): void {
    if (!this.ready) return;
    if (
      previous.key !== this.currentInputs.key ||
      previous.pathname !== this.currentInputs.pathname ||
      previous.searchString !== this.currentInputs.searchString ||
      previous.search !== this.currentInputs.search
    ) {
      this.resolveInvite();
    }
  }

  private resolveInvite(): void {
    const request = this.inviteRequest.start();
    this.setState({ errorMessage: null });

    if (!this.currentInputs.key) {
      this.setState({ errorMessage: "Shared invite key is required." });
      return;
    }

    void runTask({
      name: "resolveInvite",
      deps: this.deps,
      signal: request,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const authUser = yield* cacheRead(() =>
            this.deps.auth.getCurrentAuthUser(),
          );
          const path = yield* authUser
            ? this.resolveForAuthenticatedUser()
            : this.resolveForAnonymousUser();
          if (request.aborted) return;
          this.currentInputs.navigate(path, { replace: true });
        }),
    }).then((outcome) => {
      if (request.aborted) return;
      if (outcome.kind !== "error" && outcome.kind !== "defect") return;
      const classified = classifySharedInviteError(outcome.error);
      if (!classified.isExpectedClientError) {
        this.deps.errorHandling.events.emitDetached({
          type: "captureError",
          error: outcome.error,
          options: {
            context: "Shared invite resolution failed",
            errorClass: "yellow",
          },
        });
      }
      this.setState({ errorMessage: classified.message });
    });
  }

  private resolveForAnonymousUser(): Effect.Effect<string, unknown> {
    const { key, pathname, searchString, buildAuthRedirectPath } =
      this.currentInputs;
    if (SHARED_RESOURCE_INVITE_ID_PATTERN.test(key)) {
      return Effect.sync(() =>
        buildAuthRedirectPath({ pathname, search: searchString }),
      );
    }
    // The claim is a write, so a closed page or a new key does not stop it.
    return Effect.uninterruptible(
      Effect.tryPromise({
        try: () => this.deps.auth.ensureAnonymousUserForSharedInvite({ key }),
        catch: (error) => error,
      }),
    ).pipe(
      Effect.map((claimed) =>
        buildResolvedSharedInvitePath({
          resolved: claimed.sharedInvite,
          search: this.currentInputs.searchString,
        }),
      ),
    );
  }

  private resolveForAuthenticatedUser(): Effect.Effect<string, unknown> {
    const { key, search } = this.currentInputs;
    return Effect.gen({ self: this }, function* () {
      const resolved = yield* cacheRead(() =>
        search.resolveSharedInvite({ key }),
      );
      if (resolved.kind === "public_resource") {
        return buildResolvedSharedInvitePath({
          resolved,
          search: this.currentInputs.searchString,
        });
      }

      // The claim is a write, so a closed page or a new key does not stop it.
      const claimed = yield* Effect.uninterruptible(
        Effect.tryPromise({
          try: () =>
            search.claimSharedResourceInvite({ inviteId: resolved.inviteId }),
          catch: (error) => error,
        }),
      );
      const claimedResource = yield* cacheRead(() =>
        search.getSharedResource({
          sharedResourceId: claimed.sharedResourceId,
        }),
      ).pipe(Effect.orElseSucceed(() => null));

      if (!claimedResource) {
        return buildResolvedSharedInvitePath({
          resolved,
          claimedSharedResourceId: claimed.sharedResourceId,
          search: this.currentInputs.searchString,
        });
      }
      const claimedSearchParams = new URLSearchParams(
        this.currentInputs.searchString,
      );
      claimedSearchParams.delete("key");
      return buildSharedResourceOpenPath({
        resource: claimedResource,
        search: claimedSearchParams.toString()
          ? `?${claimedSearchParams.toString()}`
          : "",
      });
    });
  }
}
