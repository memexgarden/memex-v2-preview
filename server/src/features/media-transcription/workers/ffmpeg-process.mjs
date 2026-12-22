import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import { logStage } from "./stage-log.mjs";
import {
  createStageError,
  createTimeoutError,
  isMissingAudioStreamError,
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

export async function probeFfmpegVersion(bin = resolveFfmpegBin()) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(bin, ["-version"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    const settle = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve({
        bin,
        durationMs: Date.now() - startedAt,
        ...result,
      });
    };

    child.stdout.on("data", (chunk) => {
      stdoutChunks.push(Buffer.from(chunk));
    });
    child.stderr.on("data", (chunk) => {
      stderrChunks.push(Buffer.from(chunk));
    });
    child.on("error", (error) => {
      settle({
        ok: false,
        errorMessage: error instanceof Error ? error.message : String(error),
        errorName: error instanceof Error ? error.name : null,
        stderrSnippet: Buffer.concat(stderrChunks)
          .toString("utf8")
          .slice(0, 1000),
        stdoutSnippet: Buffer.concat(stdoutChunks)
          .toString("utf8")
          .slice(0, 1000),
      });
    });
    child.on("close", (code, signal) => {
      settle({
        ok: code === 0,
        code,
        signal,
        stderrSnippet: Buffer.concat(stderrChunks)
          .toString("utf8")
          .slice(0, 1000),
        stdoutSnippet: Buffer.concat(stdoutChunks)
          .toString("utf8")
          .slice(0, 1000),
      });
    });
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

export async function runFfmpegCommandWithTimeout({
  args,
  cwd,
  env,
  requestId,
  stage,
  stderrLineHandler = null,
  stdinText = null,
  timeoutMs,
}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const ffmpegBin = resolveFfmpegBin();
    const ffmpeg = spawn(ffmpegBin, args, {
      cwd,
      env,
      stdio: [stdinText == null ? "ignore" : "pipe", "ignore", "pipe"],
    });
    if (stdinText != null) {
      ffmpeg.stdin.on("error", () => undefined);
      ffmpeg.stdin.end(stdinText);
    }
    const stderrChunks = [];
    let settled = false;

    logStage(requestId, `${stage} ffmpeg started`, {
      cwd,
      timeoutMs,
      ffmpegBin,
      args: args.join(" "),
    });

    const settle = (handler) => (value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeoutHandle);
      handler(value);
    };

    const rejectOnce = settle(reject);
    const resolveOnce = settle(resolve);

    const timeoutHandle = setTimeout(() => {
      ffmpeg.kill("SIGKILL");
      rejectOnce(
        createStageError(
          stage,
          createTimeoutError(`ffmpeg timed out after ${timeoutMs}ms`),
          {
            args: args.join(" "),
            cwd,
            ffmpegBin,
            requestId,
            timeoutMs,
          },
        ),
      );
    }, timeoutMs);

    ffmpeg.stderr.on("data", (chunk) => {
      stderrChunks.push(Buffer.from(chunk));
    });

    if (stderrLineHandler) {
      attachLineHandler(ffmpeg.stderr, stderrLineHandler);
    }

    ffmpeg.on("error", (error) => {
      rejectOnce(
        createStageError(stage, error, {
          args: args.join(" "),
          cwd,
          ffmpegBin,
          requestId,
        }),
      );
    });
    ffmpeg.on("close", (code, signal) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString("utf8");
        const stderrSnippet = stderr.slice(-2_000);
        rejectOnce(
          createStageError(
            stage,
            new Error(
              isMissingAudioStreamError(stderr)
                ? "Missing audio stream"
                : `ffmpeg exited with code ${code}, signal ${signal}: ${stderrSnippet}`,
            ),
            {
              args: args.join(" "),
              cwd,
              code,
              ffmpegBin,
              requestId,
              signal,
              stderrSnippet,
            },
          ),
        );
        return;
      }

      logStage(requestId, `${stage} ffmpeg succeeded`, {
        cwd,
        durationMs: Date.now() - startedAt,
        ffmpegBin,
        timeoutMs,
      });
      resolveOnce({
        stderrText: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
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
