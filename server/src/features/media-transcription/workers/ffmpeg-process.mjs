import { Effect, Result } from "effect";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import { logStage } from "./stage-log.mjs";
import { attempt, attemptSync, withTimeLimit } from "./worker-effects.mjs";
import {
  createStageError,
  isMissingAudioStreamError,
  normalizeErrorBodySnippet,
} from "./worker-errors.mjs";

export function resolveFfmpegBin() {
  const configured = process.env.FFMPEG_BIN?.trim();
  return configured && configured.length > 0 ? configured : "ffmpeg";
}

export function getRuntimeDiagnostics() {
  return {
    arch: process.arch,
    configuredFfmpegBin: process.env.FFMPEG_BIN?.trim() || null,
    ffmpegBin: resolveFfmpegBin(),
    node: process.version,
    platform: process.platform,
    railwayEnvironment: process.env.RAILWAY_ENVIRONMENT_NAME ?? null,
    railwayService: process.env.RAILWAY_SERVICE_NAME ?? null,
  };
}

/**
 * An ffmpeg process that belongs to a scope. The end of the scope kills a
 * process that still runs and waits until it has ended, so its files can be
 * removed after it. `ended` gives its exit, or the error of a failed start.
 */
export function spawnFfmpeg({
  args,
  bin = resolveFfmpegBin(),
  stdinText = null,
  ...options
}) {
  return Effect.acquireRelease(
    attemptSync(() => {
      const child = spawn(bin, args, options);
      child.stdin?.on("error", () => undefined);
      if (stdinText != null) child.stdin.end(stdinText);
      const closed = new Promise((resolve) => {
        child.once("close", (code, signal) => resolve({ code, signal }));
      });
      const failed = new Promise((_resolve, reject) => {
        child.on("error", reject);
      });
      const exit = Promise.race([closed, failed]);
      exit.catch(() => undefined);
      return { child, closed, ended: attempt(() => exit) };
    }),
    ({ child, closed }) =>
      Effect.suspend(() => {
        if (child.pid === undefined) return Effect.void;
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
        return Effect.promise(() => closed);
      }),
  );
}

export function collectOutput(stream) {
  const chunks = [];
  stream.on("data", (chunk) => {
    chunks.push(Buffer.from(chunk));
  });
  return () => Buffer.concat(chunks);
}

function readFfmpegVersion(bin) {
  return Effect.gen(function* () {
    const { child, ended } = yield* spawnFfmpeg({
      args: ["-version"],
      bin,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const readStdout = collectOutput(child.stdout);
    const readStderr = collectOutput(child.stderr);
    const exit = yield* Effect.result(ended);
    return {
      exit,
      stderr: readStderr().toString("utf8"),
      stdout: readStdout().toString("utf8"),
    };
  }).pipe(Effect.scoped);
}

export function probeFfmpegVersion(bin = resolveFfmpegBin()) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    const { exit, stderr, stdout } = yield* readFfmpegVersion(bin);
    return {
      bin,
      durationMs: Date.now() - startedAt,
      ...(Result.isSuccess(exit)
        ? { ok: exit.success.code === 0, ...exit.success }
        : {
            ok: false,
            errorMessage:
              exit.failure instanceof Error
                ? exit.failure.message
                : String(exit.failure),
            errorName: exit.failure instanceof Error ? exit.failure.name : null,
          }),
      stderrSnippet: stderr.slice(0, 1000),
      stdoutSnippet: stdout.slice(0, 1000),
    };
  });
}

export function checkFfmpegAvailable() {
  return Effect.gen(function* () {
    const ffmpegBin = resolveFfmpegBin();
    const { exit, stderr, stdout } = yield* readFfmpegVersion(ffmpegBin);
    if (Result.isFailure(exit)) {
      return yield* Effect.fail(
        createStageError("ffmpeg-availability-check", exit.failure, {
          ffmpegBin,
        }),
      );
    }
    const { code, signal } = exit.success;
    if (code !== 0) {
      return yield* Effect.fail(
        new Error(
          `ffmpeg -version exited with code ${code}, signal ${signal}: ${normalizeErrorBodySnippet(stderr || stdout)}`,
        ),
      );
    }
  });
}

export function normalizeInputStream(inputStream) {
  if (!inputStream) {
    return null;
  }

  return typeof inputStream.getReader === "function"
    ? Readable.fromWeb(inputStream)
    : inputStream;
}

export function parseProgressTimeMs(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    return null;
  }

  const match = value.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) {
    return null;
  }

  const [, hours, minutes, seconds] = match;
  const totalSeconds =
    Number.parseInt(hours, 10) * 3600 +
    Number.parseInt(minutes, 10) * 60 +
    Number.parseFloat(seconds);

  return Math.round(totalSeconds * 1000);
}

export function parseSilenceBoundaryMs(line) {
  const match = line.match(/silence_end:\s*(\d+(?:\.\d+)?)/);
  if (!match) {
    return null;
  }

  return Math.round(Number.parseFloat(match[1]) * 1000);
}

export function runFfmpegCommandWithTimeout({
  args,
  cwd,
  env,
  requestId,
  stage,
  stderrLineHandler = null,
  stdinText = null,
  timeoutMs,
}) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    const ffmpegBin = resolveFfmpegBin();
    const failStage = (error, details = {}) =>
      createStageError(stage, error, {
        args: args.join(" "),
        cwd,
        ffmpegBin,
        requestId,
        ...details,
      });
    const { child, ended } = yield* spawnFfmpeg({
      args,
      bin: ffmpegBin,
      cwd,
      env,
      stdinText,
      stdio: [stdinText == null ? "ignore" : "pipe", "ignore", "pipe"],
    });
    const readStderr = collectOutput(child.stderr);
    if (stderrLineHandler) {
      attachLineHandler(child.stderr, stderrLineHandler);
    }

    logStage(requestId, `${stage} ffmpeg started`, {
      cwd,
      timeoutMs,
      ffmpegBin,
      args: args.join(" "),
    });

    const { code, signal } = yield* withTimeLimit(
      ended.pipe(Effect.mapError((error) => failStage(error))),
      {
        message: "ffmpeg timed out",
        milliseconds: timeoutMs,
        toError: (error) => failStage(error, { timeoutMs }),
      },
    );
    const stderrText = readStderr().toString("utf8");
    if (code !== 0) {
      const stderrSnippet = stderrText.slice(-2_000);
      return yield* Effect.fail(
        failStage(
          new Error(
            isMissingAudioStreamError(stderrText)
              ? "Missing audio stream"
              : `ffmpeg exited with code ${code}, signal ${signal}: ${stderrSnippet}`,
          ),
          { code, signal, stderrSnippet },
        ),
      );
    }

    logStage(requestId, `${stage} ffmpeg succeeded`, {
      cwd,
      durationMs: Date.now() - startedAt,
      ffmpegBin,
      timeoutMs,
    });
    return { stderrText };
  }).pipe(Effect.scoped);
}

export function formatSeconds(milliseconds) {
  return (milliseconds / 1000).toFixed(3);
}

export function attachLineHandler(stream, onLine) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (line.length > 0) {
        onLine(line);
      }
      newlineIndex = buffer.indexOf("\n");
    }
  });
}
