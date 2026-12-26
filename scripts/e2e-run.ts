import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { run } from "e2e/runner";
import { classifyReport } from "./e2e-results.ts";
import { execute } from "./e2e-process.ts";
import { withDevSlot } from "./dev-slot.ts";
import {
  buildCommands,
  verifyDeployedRevision,
  webApp,
} from "../testing/e2e/project.ts";

const root = process.cwd();
const appRoot = path.resolve(process.env.E2E_APP_ROOT ?? root);
if (
  !webApp.command &&
  (!process.env.E2E_BUILT_REVISION || !verifyDeployedRevision)
) {
  throw new Error(
    "An externally deployed test app needs E2E_BUILT_REVISION and a project-owned verifyDeployedRevision check.",
  );
}
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => controller.abort(new Error(signal)));
}
const output = process.env.E2E_OUTPUT ?? "testing/e2e/.artifacts/web";
const artifactRoot = path.resolve(root, "testing/e2e/.artifacts");
if (!path.resolve(root, output).startsWith(`${artifactRoot}${path.sep}`)) {
  throw new Error("E2E_OUTPUT must be a child of testing/e2e/.artifacts.");
}
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const record = {
  sourceHead: revision,
  builtRevision: process.env.E2E_BUILT_REVISION ?? revision,
  selection: process.argv.slice(2).filter((argument) => argument !== "--"),
  target: "web",
  status: "startup-failure",
};
try {
  await withDevSlot(
    "bench",
    async () => {
      try {
        if (!webApp.command) {
          await verifyDeployedRevision!(record.builtRevision);
        }
        for (const command of buildCommands) {
          const code = await execute({
            executable: command.executable,
            args: [...(command.args ?? [])],
            cwd: path.resolve(appRoot, command.cwd ?? "."),
            env: { ...process.env, ...command.env },
            signal: controller.signal,
          });
          if (code !== 0) {
            throw new Error(`E2E app build exited ${code}`);
          }
        }
        process.env.E2E_TELEMETRY_DISABLED = "1";
        const result = await run({
          cwd: root,
          config: "e2e.config.ts",
          files: record.selection,
          interruptSignal: controller.signal,
        });
        record.status = classifyReport(result.report.run);
        console.log(`E2E ${record.status}. Evidence: ${output}`);
        process.exitCode =
          record.status === "passed" && result.exitCode === 0 ? 0 : 1;
      } catch (error) {
        console.error(error);
        process.exitCode = 1;
      } finally {
        await writeFile(
          path.join(output, "execution.json"),
          `${JSON.stringify(record, null, 2)}\n`,
        );
      }
    },
    {
      command: `e2e-run ${record.selection.join(" ")}`,
      cwd: root,
      signal: controller.signal,
    },
  );
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(error);
  }
  process.exitCode = 1;
}
