import type { E2EConfig } from "e2e";
import { mobile, type DeviceProvider } from "@e2e-dev/mobile";
import path from "node:path";
import { pathToFileURL } from "node:url";

const platform = process.env.E2E_MOBILE_PLATFORM;
const providerPath = process.env.E2E_MOBILE_PROVIDER;
const bundleId = process.env.E2E_MOBILE_APP_ID;
if (
  (platform !== "ios" && platform !== "android") ||
  !providerPath ||
  !bundleId
) {
  throw new Error(
    "Native tests need E2E_MOBILE_PLATFORM, E2E_MOBILE_PROVIDER, and E2E_MOBILE_APP_ID in a trusted isolated job.",
  );
}
const { default: provider } = (await import(
  pathToFileURL(path.resolve(providerPath)).href
)) as { default: DeviceProvider };
export default {
  tests: ["testing/e2e/mobile/**/*.e2e.ts"],
  targets: [
    {
      name: platform,
      engine: mobile({ platform, device: provider }),
      app: { bundleId, appPath: process.env.E2E_MOBILE_APP_PATH },
    },
  ],
  workers: 1,
  retries: 0,
  output: "testing/e2e/.artifacts/mobile",
  reporters: ["list", "junit", "markdown"],
  trace: "retain-on-failure",
} satisfies E2EConfig;
