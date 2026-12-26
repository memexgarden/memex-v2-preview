import { Badge } from "@/features/core/ui/coss/badge";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/features/core/ui/coss/alert";
import { Input } from "@/features/core/ui/coss/input";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { useLogic } from "@/features/core/logic/use-logic";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { MemexServerUpdatePageStatus } from "../utils/extension/server-update";
import { BackendProfilesPageLogic } from "../ui/backend-profiles-page-logic";
import type {
  MemexBackendProfile,
  MemexBackendProfileStore,
  MemexStoredCompatibility,
} from "@/features/self-hosting/utils/profiles";
export function BackendProfilesPage() {
  const { bgModules, globalLogic } = useUIContext();
  const { logic, state: viewState } = useLogic({
    LogicClass: BackendProfilesPageLogic,
    deps: { bgModules, globalLogic },
  });
  const {
    store,
    compatibility,
    origin,
    busy,
    error,
    serverUpdate,
    updateServerState,
    updateServerError,
    serverUpdateLoadState,
    serverUpdateLoadError,
  } = viewState;
  const activeProfile = store?.profiles.find(
    (profile) => profile.id === store.activeProfileId,
  );
  const { setOrigin } = logic;
  return (
    <main className={"min-h-screen bg-background text-foreground p-8"}>
      <>
        {
          <header
            className={
              "max-w-230 mx-auto mb-4 flex items-start justify-between gap-6"
            }
          >
            <>
              <div>
                <h1 className={"text-sm"}>Memex servers</h1>
                <p className={cn("text-sm", "text-muted-foreground")}>
                  Choose where this extension stores and processes data.
                </p>
              </div>
              <Button
                onClick={() => window.close()}
                aria-label="Close"
                variant={"secondary"}
                size={"sm"}
              >
                <>×</>
              </Button>
            </>
          </header>
        }

        {
          <div
            className={
              "max-w-230 mx-auto mb-4 flex flex-col sm:flex-row gap-2.5"
            }
          >
            <>
              <Input
                value={origin}
                placeholder="https://memex.example.com"
                onChange={(event) => setOrigin(event.target.value)}
                aria-label={"Self-hosted Memex address"}
                className="min-w-0 flex-1"
              />
              <Button
                disabled={!origin.trim() || busy != null}
                onClick={() => void logic.addServer()}
                variant={"default"}
              >
                <>{busy === "add" ? "Connecting…" : "Add server"}</>
              </Button>
            </>
          </div>
        }

        {error ? (
          <Alert
            className={"max-w-230 mx-auto mb-4"}
            role={"alert"}
            variant={"error"}
          >
            <>{error}</>
          </Alert>
        ) : null}

        {activeProfile?.kind === "self-hosted" ? (
          <OptionsServerUpdateNotice
            serverUpdate={serverUpdate}
            message={compatibility[activeProfile.id]?.message}
            updating={updateServerState === "running"}
            updateError={updateServerError}
            loadError={serverUpdateLoadError}
            retrying={serverUpdateLoadState === "running"}
            onUpdate={() => void logic.updateServer()}
            onRetry={() => void logic.loadServerUpdate()}
          />
        ) : null}

        {
          <div className={"max-w-230 my-0 mx-auto border-t"}>
            <>
              {store?.profiles.map((profile) => (
                <ServerRow
                  key={profile.id}
                  profile={profile}
                  isDeploymentDefault={
                    profile.discovery.publicOrigin === store.defaultPublicOrigin
                  }
                  active={store.activeProfileId === profile.id}
                  compatibility={compatibility[profile.id]}
                  busy={busy}
                  run={logic.runCommand}
                />
              ))}
            </>
          </div>
        }
      </>
    </main>
  );
}
function OptionsServerUpdateNotice(props: {
  serverUpdate: MemexServerUpdatePageStatus | null;
  message?: string;
  updating: boolean;
  updateError: string | null;
  loadError: string | null;
  retrying: boolean;
  onUpdate: () => void;
  onRetry: () => void;
}) {
  const required = props.serverUpdate?.required === true;
  const isAdmin = props.serverUpdate?.isAdmin;
  const signedIn = props.serverUpdate?.signedIn;
  const update = props.serverUpdate?.update ?? null;
  const completed = props.serverUpdate?.completed ?? null;
  const running = update?.status === "running";
  const updateError =
    props.updateError ?? (update?.status === "failed" ? update.error : null);
  const reason = props.message ?? "This extension needs a newer server.";
  if (!running && !required && !completed && !updateError && !props.loadError) {
    return null;
  }
  return (
    <div className={"max-w-230 mx-auto mb-4 flex flex-col gap-2"}>
      {completed ? (
        <Alert variant={"success"}>
          <AlertTitle>Server updated</AlertTitle>
          <AlertDescription>
            {`The server now runs ${completed.version}, and the extension is connected to it again.`}
          </AlertDescription>
        </Alert>
      ) : null}
      {running || required ? (
        <Alert variant={running ? "info" : "warning"}>
          <AlertTitle>
            {running ? "Updating the server" : "Server update required"}
          </AlertTitle>
          <AlertDescription>
            {running
              ? `The server is updating from ${update.fromVersion}. The extension reconnects when it is done.`
              : signedIn === false
                ? `${reason} Sign in with an instance admin account to update the server.`
                : isAdmin === false
                  ? `${reason} Ask your instance admin to update the server.`
                  : reason}
          </AlertDescription>
          {running || isAdmin ? (
            <AlertAction>
              <Button
                loading={running || props.updating}
                disabled={running || props.updating}
                onClick={props.onUpdate}
                size={"sm"}
              >
                Update server
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      ) : null}
      {updateError ? (
        <Alert variant={"error"}>
          <AlertDescription>{updateError}</AlertDescription>
        </Alert>
      ) : null}
      {props.loadError ? (
        <Alert variant={"error"}>
          <AlertDescription>{`Could not read the server update status: ${props.loadError}`}</AlertDescription>
          <AlertAction>
            <Button
              loading={props.retrying}
              disabled={props.retrying}
              onClick={props.onRetry}
              size={"sm"}
              variant={"outline"}
            >
              Retry
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
    </div>
  );
}
function ServerRow(props: {
  profile: MemexBackendProfile;
  isDeploymentDefault: boolean;
  active: boolean;
  compatibility?: MemexStoredCompatibility;
  busy: string | null;
  run: BackendProfilesPageLogic["runCommand"];
}) {
  const key = props.profile.id;
  return (
    <div
      data-active={props.active}
      className={
        "flex flex-col md:flex-row md:items-center md:justify-between gap-4"
      }
    >
      <>
        {
          <div className={"min-w-0 flex-1"}>
            <>
              {
                <span className={cn("text-sm", "flex items-center gap-2")}>
                  <>
                    {props.profile.discovery.displayName}
                    {props.active ? (
                      <Badge size="sm" variant={"success"}>
                        Active
                      </Badge>
                    ) : null}
                  </>
                </span>
              }
              <p className={cn("text-sm", "text-muted-foreground")}>
                {props.profile.discovery.publicOrigin}
              </p>
              <p className={cn("text-sm", "text-muted-foreground")}>
                Server {props.profile.discovery.serverVersion}
                {props.compatibility ? ` · ${props.compatibility.message}` : ""}
              </p>
            </>
          </div>
        }
        {
          <div
            className={
              "flex items-center flex-wrap justify-start md:justify-end gap-2"
            }
          >
            <>
              {!props.active ? (
                <Button
                  disabled={props.busy != null}
                  onClick={() =>
                    void props.run(`switch:${key}`, {
                      action: "switch",
                      profileId: key,
                    })
                  }
                  variant={"outline"}
                  size={"sm"}
                >
                  <>Use</>
                </Button>
              ) : null}
              {props.profile.kind === "self-hosted" ? (
                <>
                  <Button
                    disabled={props.busy != null}
                    onClick={() =>
                      void props.run(`pair:${key}`, {
                        action: "begin-pairing",
                        profileId: key,
                      })
                    }
                    variant={"outline"}
                    size={"sm"}
                  >
                    <>Sign in</>
                  </Button>
                  <Button
                    disabled={props.busy != null}
                    onClick={() =>
                      void props.run(`check:${key}`, {
                        action: "check-compatibility",
                        profileId: key,
                      })
                    }
                    variant={"outline"}
                    size={"sm"}
                  >
                    <>Check</>
                  </Button>
                  <Button
                    variant="link"
                    render={
                      <a
                        href={props.profile.discovery.serverUpdateUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Manage"
                      />
                    }
                  >
                    Manage
                  </Button>
                  <Button
                    disabled={props.busy != null || props.isDeploymentDefault}
                    onClick={() =>
                      void props.run(`remove:${key}`, {
                        action: "remove",
                        profileId: key,
                      })
                    }
                    variant={"destructive"}
                    size={"sm"}
                  >
                    <>
                      {props.busy === `remove:${key}` ? "Removing…" : "Remove"}
                    </>
                  </Button>
                </>
              ) : null}
            </>
          </div>
        }
      </>
    </div>
  );
}
