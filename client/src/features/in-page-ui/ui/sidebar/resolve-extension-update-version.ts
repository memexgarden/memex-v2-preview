export function resolveExtensionUpdateVersion(
  releaseVersion: string,
  newVersion?: string,
): string {
  if (newVersion != null && newVersion.length > 0) {
    return newVersion;
  }

  try {
    const manifestVersion = chrome.runtime?.getManifest?.().version;
    if (manifestVersion != null && manifestVersion.length > 0) {
      return manifestVersion;
    }
  } catch {
    // The runtime may already be invalidated by the time this overlay renders.
  }

  return releaseVersion;
}
