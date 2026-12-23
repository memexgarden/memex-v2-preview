import { spawn } from "child_process";
import process from "node:process";
import { setTimeout } from "node:timers";
import { createDevProcessLifecycle } from "./dev-process-lifecycle.mjs";

let isShuttingDown = false;
const profile = resolveProfile(process.argv.slice(2));
const lifecycle = createDevProcessLifecycle({
  label: `dev:web:${profile}`,
  onCleanup: () => shutdown(0),
});

function resolveProfile(args) {
  const profileArgIndex = args.indexOf("--profile");
  if (profileArgIndex !== -1) {
    const profileArg = args[profileArgIndex + 1];
    if (!profileArg) {
      throw new Error("Expected a profile after --profile");
    }
    return profileArg;
  }

  return process.env.MEMEX_WEB_DEV_PROFILE || "web";
}

function getAppDevScript() {
  switch (profile) {
    case "web":
      return "dev:web";
    case "mobile":
      return "dev:web:mobile";
    case "viewer":
      return "dev:web:viewer";
    case "sidebar":
      return "dev:web:sidebar";
    case "full":
      return "dev:web:full";
    default:
      throw new Error(
        `Unknown web dev profile "${profile}". Expected web, mobile, viewer, sidebar, or full.`,
      );
  }
}

function spawnChild(label, command, args, options = {}) {
  const child = spawn(command, args, {
    stdio: "inherit",
    detached: true,
    env: process.env,
  });

  child.on("exit", (code) => {
    if (isShuttingDown) {
      return;
    }
    if (code && code !== 0) {
      process.stderr.write(`[${label}] exited with code ${code}\n`);
      if (options.optional) {
        process.stderr.write(
          `[${label}] continuing without optional dev service\n`,
        );
        return;
      }
      shutdown(code);
    }
  });

  lifecycle.trackChild(child);
  return child;
}

function shutdown(code = 0) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  lifecycle.terminateAll("SIGTERM");
  setTimeout(() => {
    lifecycle.terminateAll("SIGKILL");
    lifecycle.disarm();
    process.exit(code);
  }, 1000).unref();
}

spawnChild("web-app", "pnpm", ["--filter", "client", "run", getAppDevScript()]);

if (profile === "mobile" || profile === "full") {
  spawnChild("ios-export-bridge", "pnpm", ["run", "dev:ios-export-bridge"], {
    optional: true,
  });
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0));
process.on("exit", () => {
  lifecycle.terminateAll("SIGTERM");
});
