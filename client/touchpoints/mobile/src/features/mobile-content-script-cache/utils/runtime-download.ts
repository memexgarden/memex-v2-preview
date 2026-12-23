import {
  calculateSha256Base64Async,
  calculateSha256HexAsync,
} from "~/features/core/utils/sha256";
import type { MobileContentScriptServiceInterface } from "../services/types";
import type {
  MobileContentScriptManifest,
  MobileContentScriptStageManifest,
} from "../types";
import {
  parseManifest,
  validateManifestCompatibility,
} from "./runtime-manifest";

async function sourceMatchesSha256(
  source: string,
  sha256: string | undefined,
): Promise<boolean> {
  if (!sha256) {
    return true;
  }

  const expected = sha256.trim();
  // SHA-256 is 64 characters in hex and 44 in padded base64. Hex compares
  // case-insensitively; base64 is case-sensitive and compares exactly.
  if (expected.length === 64) {
    const actual = await calculateSha256HexAsync(source);
    return actual.toLowerCase() === expected.toLowerCase();
  }
  return (await calculateSha256Base64Async(source)) === expected;
}

async function assertSourceMatchesManifestHash(params: {
  sha256: string | undefined;
  source: string;
}): Promise<void> {
  if (!(await sourceMatchesSha256(params.source, params.sha256))) {
    throw new Error("Mobile sidebar script hash did not match manifest");
  }
}

/** Fetches the manifest and checks that this app can run its bundle. */
export async function fetchCompatibleManifest(params: {
  service: MobileContentScriptServiceInterface;
  manifestUrl: string;
  appVersion: string;
  isProduction: boolean;
}): Promise<MobileContentScriptManifest> {
  const manifestResponse = await params.service.fetch(params.manifestUrl, {
    cache: "no-store",
  });
  if (!manifestResponse.ok) {
    throw new Error(
      `Mobile sidebar manifest fetch failed: ${manifestResponse.status}`,
    );
  }
  const manifest = parseManifest(await manifestResponse.json());
  if (!manifest) {
    throw new Error("Mobile sidebar manifest is invalid");
  }
  validateManifestCompatibility({
    manifest,
    manifestUrl: params.manifestUrl,
    appVersion: params.appVersion,
    isProduction: params.isProduction,
  });
  return manifest;
}

/** Fetches one script and checks it against its manifest hash. */
export async function fetchScript(params: {
  service: MobileContentScriptServiceInterface;
  stage: MobileContentScriptStageManifest;
}): Promise<string> {
  const { stage } = params;
  const scriptResponse = await params.service.fetch(stage.scriptUrl);
  if (!scriptResponse.ok) {
    throw new Error(
      `Mobile sidebar script fetch failed: ${scriptResponse.status}`,
    );
  }
  const source = await scriptResponse.text();
  if (!source.trim()) {
    throw new Error("Mobile sidebar script was empty");
  }
  await assertSourceMatchesManifestHash({ sha256: stage.sha256, source });
  return source;
}

/** Fetches the development script, which has no manifest and no hash. */
export async function fetchDirectScript(params: {
  service: MobileContentScriptServiceInterface;
  scriptUrl: string;
}): Promise<string> {
  const scriptResponse = await params.service.fetch(params.scriptUrl, {
    cache: "no-store",
  });
  if (!scriptResponse.ok) {
    throw new Error(
      `Mobile sidebar direct script fetch failed: ${scriptResponse.status}`,
    );
  }
  const source = await scriptResponse.text();
  if (!source.trim()) {
    throw new Error("Mobile sidebar direct script was empty");
  }
  return source;
}
