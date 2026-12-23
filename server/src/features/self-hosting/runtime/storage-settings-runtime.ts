import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { Effect } from "effect";
import { z } from "zod";
import type { InstanceStorageSettings } from "@app/common/features/self-hosting/utils/storage-settings";
import {
  buildObjectStorageEnvironment,
  parseEnvFile,
  updateEnvironment,
} from "../../../../launcher/storage-environment.mjs";
import { RequestBodyError } from "./http";

const field = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .regex(/^[^\p{Cc}"\\]+$/u);
export const instanceS3FieldsSchema = z.object({
  endpoint: field.url().refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  }),
  bucket: field.regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
  region: field.regex(/^[a-zA-Z0-9-]+$/),
  accessKeyId: field,
  secretAccessKey: field,
});
const storageUpdateSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("local") }),
  z.object({ mode: z.literal("s3") }).extend(instanceS3FieldsSchema.shape),
]);

async function replaceFile(params: {
  filePath: string;
  temporary: string;
  contents: string;
}): Promise<void> {
  try {
    await writeFile(params.temporary, params.contents, {
      flag: "wx",
      mode: 0o600,
    });
    await rename(params.temporary, params.filePath);
  } finally {
    await rm(params.temporary, { force: true });
  }
}

export function createStorageSettingsRuntime(env = process.env) {
  const envPath =
    env.MEMEX_RUNTIME_MODE === "self-hosted" ? env.MEMEX_ENV_FILE : undefined;
  const activeRevision = env.MEMEX_STORAGE_SETTINGS_REVISION || undefined;

  const snapshot = (saved: NodeJS.ProcessEnv): InstanceStorageSettings => {
    const backend = saved.MEMEX_OBJECT_STORAGE_BACKEND;
    const mode =
      backend === "posix"
        ? "local"
        : backend === "s3" || env.MEMEX_OBJECT_STORAGE_BACKEND === "s3"
          ? "s3"
          : "local";
    return {
      mode,
      endpoint:
        mode === "s3" ? (saved.MEMEX_OBJECT_STORAGE_S3_ENDPOINT ?? "") : "",
      bucket: mode === "s3" ? (saved.MEMEX_OBJECT_STORAGE_S3_BUCKET ?? "") : "",
      region: mode === "s3" ? (saved.MEMEX_OBJECT_STORAGE_S3_REGION ?? "") : "",
      editable: !!envPath,
      restartRequired:
        !!envPath && activeRevision !== saved.MEMEX_STORAGE_SETTINGS_REVISION,
    };
  };

  const readEnvFile = (filePath: string) =>
    Effect.tryPromise({
      try: (signal) => readFile(filePath, { encoding: "utf8", signal }),
      catch: (error) => error,
    });

  return {
    read(): Effect.Effect<InstanceStorageSettings, unknown> {
      if (!envPath) return Effect.succeed(snapshot(env));
      return Effect.map(readEnvFile(envPath), (source) =>
        snapshot(parseEnvFile(source)),
      );
    },

    save(input: unknown): Effect.Effect<InstanceStorageSettings, unknown> {
      return Effect.gen(function* () {
        if (!envPath) {
          return yield* Effect.fail(
            new RequestBodyError(
              "This deployment manages its own storage configuration.",
              409,
            ),
          );
        }
        const result = storageUpdateSchema.safeParse(input);
        if (!result.success) {
          return yield* Effect.fail(
            new RequestBodyError(
              "Enter a valid S3 endpoint, bucket, region, and credentials.",
              400,
            ),
          );
        }
        const settings = result.data;
        const source = yield* readEnvFile(envPath);
        const current = parseEnvFile(source);
        const s3 = settings.mode === "s3" ? settings : null;
        const revision = randomUUID();
        const { MEMEX_OBJECT_STORAGE_URL, MEMEX_S3_ENDPOINT, ...storage } =
          buildObjectStorageEnvironment(
            {
              storageMode: settings.mode,
              s3Endpoint: s3?.endpoint ?? "",
              s3Bucket: s3?.bucket ?? "",
              s3Region: s3?.region ?? "",
              s3AccessKeyId: s3?.accessKeyId ?? "",
              s3SecretAccessKey: s3?.secretAccessKey ?? "",
            },
            current,
          );
        const values = {
          ...storage,
          MEMEX_STORAGE_MODE: settings.mode,
          MEMEX_STORAGE_SETTINGS_REVISION: revision,
        };
        yield* Effect.tryPromise({
          try: () =>
            replaceFile({
              filePath: envPath,
              temporary: `${envPath}.${revision}.tmp`,
              contents: updateEnvironment(source, values),
            }),
          catch: (error) => error,
        });
        return snapshot({ ...current, ...values });
      });
    },
  };
}
