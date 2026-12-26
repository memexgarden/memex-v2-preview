import { Effect } from "effect";
import type { MobileRuntimeGlobal } from "./runtime-globals";
import type { SidebarRuntimeStage1Handoff } from "./stage-handoff";

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Loads the page tools stage. Reports a failure while its core still runs. */
export function loadPageTools(
  global: MobileRuntimeGlobal,
  handoff: SidebarRuntimeStage1Handoff,
): void {
  if (handoff.pageToolsStatus !== "idle") {
    return;
  }
  handoff.pageToolsStatus = "loading";
  const load = Effect.gen(function* () {
    // The registry asks the app for the chunks this script does not hold.
    const pageTools = yield* request(() => import("./drawer"));
    yield* request(() => pageTools.bootPageHelperTools());
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        handoff.pageToolsStatus = "idle";
        // The cleanup ends this load too, when the user leaves the page.
        if (global.__memexSidebarRuntimeStage1 !== handoff) {
          return;
        }
        handoff.errorHandling.captureError(error, {
          context: "mobile-page-helper:page-tools-load",
          errorClass: "red",
        });
      }),
    ),
  );
  void Effect.runPromise(load);
}
