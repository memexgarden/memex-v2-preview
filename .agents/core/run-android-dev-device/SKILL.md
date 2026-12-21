---
name: run-android-dev-device
description: Set up, launch, diagnose, and recover the Memex V2 Android development build on a USB device or emulator. Use for local recorder work, Expo and Metro recovery, ADB reverse routing, Android build and install decisions, and WebView or white-screen diagnosis.
---

# Run Android Dev Device

Use this workflow from the Memex V2 repository root. Keep the development app separate from production:

- The Android `debug` build adds `.dev` to the checkout's `applicationId`, so use `garden.memex.mobile.dev`.
- The production package is `garden.memex.mobile`. Do not clear, uninstall, or overwrite it.
- Do not read or copy values from `.env.local` or production environment files. Never put passwords, tokens, or device serials in this skill.

## Stop conditions

Stop and ask the user when the target serial, backend profile, required credential, or destructive local database action is unclear. Never reset the local database or change production app data automatically.

## Preflight

1. Confirm the repository root with `git rev-parse --show-toplevel`. Check that `package.json`, `client/touchpoints/mobile/package.json`, and `node_modules/` are present. Run `pnpm install` only when dependencies are absent or the user requests dependency repair.
2. For the local backend, check `pnpm run db:status` (or `node server/launcher/cli.mjs status`). `pnpm run dev:backend:railway` starts the native local backend stack (no Docker or Colima needed).
3. Check `adb version`, `java -version`, and `adb devices -l`. Resolve an unauthorized or offline target before continuing. If there are multiple ready targets, pass one serial to the helper.
4. Derive Android SDK, build-tools, NDK, Gradle, and JDK requirements from the current checkout (`client/touchpoints/mobile/android/` and its Gradle error output). Install or select only what the active checkout requests. Do not treat a version from an old run as a universal requirement.

## Start the local recorder stack

Run each command in its own long-running terminal from the repository root:

1. `pnpm run dev:backend:railway` — local database, API gateway and functions plus transcription, background workers, agent runtime, and provider runtime.
2. `pnpm run dev:web` — Vite web runtime on port `3002`.
3. Metro with the explicit local-backend profile:

    ```bash
    MOBILE_LOCAL_BACKEND_HOST=127.0.0.1 \
      node client/touchpoints/mobile/scripts/run-expo-command.mjs --local-backend start --dev-client
    ```

Set the host on the command line. Do not use an unverified `.env.local` value or rely on its precedence. Confirm that the local profile resolves the dashboard and API endpoints to the host reached through `127.0.0.1`; stop if it resolves to production or an unexpected host.

Physical Android devices and Android emulators use different local-host routing. With a physical device and ADB reverse, the WebView can use `http://127.0.0.1:3002` and the local API can use `http://127.0.0.1:54321`; the reverse routes send those requests to the development host. An Android emulator uses `10.0.2.2` to reach the development host instead. Do not replace a physical device's ADB-reverse localhost with `10.0.2.2`.

## Decide whether to build

Build and install only when the dev package is absent, or when native code, native configuration, or native dependencies changed. From `client/touchpoints/mobile/`, use:

```bash
MOBILE_LOCAL_BACKEND_HOST=127.0.0.1 \
SENTRY_DISABLE_AUTO_UPLOAD=true \
node scripts/run-expo-command.mjs --local-backend run:android --device
```

For multiple devices, add the selected Expo device argument. The command uses the checkout's local-backend profile and can derive the connected device architecture. JavaScript and web changes need Metro or Vite refresh only; they do not need a native rebuild.

## Connect and recover the app

After the dev package is installed, run the bundled helper:

```bash
bash .agents/core/run-android-dev-device/scripts/connect-device.sh [ANDROID_SERIAL]
```

It auto-selects only one ready device or emulator, verifies `garden.memex.mobile.dev`, warns about host ports that are not listening, adds these ADB reverse routes, and opens the dev client:

```text
3002  54321  8080  8081  18083  18084
```

The preferred recovery link is:

```text
exp+mobile-app://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081
```

The manifest also registers `memex`, so use the same URL with the `memex://` scheme if the preferred scheme does not resolve. Allow the initial Metro cache and app bootstrap delay before treating a white screen as a native crash.

## Diagnose failures

Resolve the dev PID, then filter the process log:

```bash
SERIAL=<selected-serial>
PID="$(adb -s "$SERIAL" shell pidof -s garden.memex.mobile.dev | tr -d '\r')"
adb -s "$SERIAL" logcat --pid="$PID"
```

Useful tags and terms include `Expo`, `ReactNative`, `ReactNativeJS`, `AndroidRuntime`, `WebView`, `chromium`, `SoLoader`, `FATAL EXCEPTION`, `Metro`, `recorder`, `audio`, `transcription`, `agent`, and `provider`.

For a white screen, check in this order: Metro on `8081`, Vite on `3002`, the local API on `54321`, the recorder/provider services on `8080`, `18083`, and `18084`, then the ADB reverse list. Reload with the dev link and allow the first cache/bootstrap work to finish before blaming native code. ADB reverse covers device-to-host local routing; VPN or DNS can still block external transcription and model-provider traffic.

If login stalls, inspect the actual WebView auth request URL and its preflight `OPTIONS` request. Confirm the hostname and port match the target: `127.0.0.1:54321` for a physical device using ADB reverse, or `10.0.2.2:54321` for an Android emulator. Inspect the URL and status only; do not copy request headers, cookies, tokens, or bodies.

## Resources

- Use [scripts/connect-device.sh](scripts/connect-device.sh) for deterministic device selection, package verification, reverse setup, and dev-client recovery.
