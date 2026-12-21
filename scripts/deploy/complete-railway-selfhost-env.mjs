import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";

const [environmentPath, projectTokenPath, registryPasswordPath] =
  process.argv.slice(2);
if (!environmentPath || !projectTokenPath || !registryPasswordPath) {
  throw new Error(
    "Expected .env path, project token file, and registry password file",
  );
}
const projectToken = (await readFile(projectTokenPath, "utf8")).trim();
const registryPassword = (await readFile(registryPasswordPath, "utf8")).trim();
if (!/^[0-9a-f-]{36}$/i.test(projectToken)) {
  throw new Error("Project token has an unexpected format");
}
if (!registryPassword || /[\r\n]/.test(registryPassword)) {
  throw new Error("Registry password has an unexpected format");
}
const additions = {
  MEMEX_RAILWAY_PROJECT_TOKEN: projectToken,
  MEMEX_REGISTRY_USERNAME: "memex-release",
  MEMEX_REGISTRY_PASSWORD: registryPassword,
  MEMEX_RAILWAY_USE_EXISTING_DOMAIN: "true",
  MEMEX_RAILWAY_PROJECT_NAME: "memex-selfhost-onboard-test",
};
const original = await readFile(environmentPath, "utf8");
const existing = original
  .split("\n")
  .filter(
    (line) => !Object.keys(additions).some((key) => line.startsWith(`${key}=`)),
  )
  .join("\n");
const updated = `${existing.trimEnd()}\n${Object.entries(additions)
  .map(([key, value]) => `${key}=${value}`)
  .join("\n")}\n`;
await writeFile(environmentPath, updated, { mode: 0o600 });
process.stdout.write(
  "Railway installer settings added to generated environment\n",
);
