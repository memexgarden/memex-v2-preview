// The jobs of the scheduled black box suite, and what it leaves out.
// `.github/workflows/black-box-schedule.yml` has one GitHub job per group.
import { webGroups } from "../../testing/e2e/scripts/web-groups.mjs";
import { leftOutTests } from "./left-out-tests.mjs";

const IDLE_SLEEP =
  "server/src/features/self-hosting/runtime/launcher-idle-sleep.test.ts";
const X_BROADCAST =
  "server/src/features/twitter/handlers/x-broadcast-replay.test.ts";

export const exclusions = [
  {
    what: "testing/e2e/mobile/",
    reason:
      "the native app needs an iOS simulator or an Android emulator; pnpm run test:e2e:full runs it",
  },
  {
    what: IDLE_SLEEP,
    reason:
      "needs a backend of its own that sleeps after one idle minute; pnpm run test:e2e:full runs it",
  },
  {
    what: X_BROADCAST,
    reason: "needs a Groq key and a live broadcast on X",
  },
];

/** The backend tests that pull requests leave out and that this suite runs. */
export const backendFiles = leftOutTests.stack
  .map(({ file }) => file)
  .filter((file) => file !== IDLE_SLEEP && file !== X_BROADCAST);

export const webGroup = (name) => webGroups.find((group) => group.ns === name);

export const blackBoxGroups = [
  ...webGroups.map(({ ns }) => ns),
  "extension",
  "backend",
];
