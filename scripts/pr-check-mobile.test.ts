import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { check, commit, fixture, RECEPTOR_CHECK } from "./pr-check-fixture.ts";

// One changed file for each reason that makes the maintainer's review build an
// app. The app imports `shared.ts` and does not import `unused.ts`.
const MOBILE_FILES = {
  "client/touchpoints/mobile/app/index.ts": "export {};\n",
  "client/touchpoints/mobile/index.js": "export {};\n",
  "client/touchpoints/mobile/src/app.ts":
    'import "@app/common/features/core/shared";\n',
  "client/touchpoints/mobile/src/app.test.ts": "export {};\n",
  "common/src/features/core/shared.ts": "export {};\n",
  "common/src/features/core/unused.ts": "export {};\n",
  "client/src/features/mobile-saved-page/ui/index.tsx": "export {};\n",
  "pnpm-lock.yaml": "lockfileVersion: 9\n",
};
const mobileChange = (context: TestContext, file: string) => {
  const setup = fixture(context, { files: MOBILE_FILES });
  commit(setup.work, { [file]: "export const changed = true;\n" }, "change");
  return setup;
};

test("a mobile change runs its portable checks and names the native review for a maintainer", (context) => {
  for (const file of [
    "client/touchpoints/mobile/src/app.ts",
    "common/src/features/core/shared.ts",
    "client/src/features/mobile-saved-page/ui/index.tsx",
    "pnpm-lock.yaml",
  ]) {
    const result = check(mobileChange(context, file));
    assert.equal(result.status, 0, result.output);
    const [before, after] = result.output.split("All applicable checks passed");
    for (const part of [before!, after!]) {
      assert.ok(
        part.includes(
          `- Native mobile review: not run here, it needs a Mac with Xcode, an iPhone simulator and provider keys. 1 changed file(s) can affect the mobile app, such as ${file}. A maintainer runs \`pnpm run ci:local:project\``,
        ),
        `${file}\n${result.output}`,
      );
      assert.match(part, /- Agent review: not run here, it needs AI accounts/);
    }
    const ran = result.log.map((line) => line.replace(/ base=\w+$/, ""));
    assert.match(ran[0]!, /^pnpm run ci:checks/);
    assert.ok(ran.includes(RECEPTOR_CHECK), ran.join("\n"));
    assert.ok(!ran.some((line) => /ci:local:project|mobile-review/.test(line)));
    // `test:app` has the unit tests of the mobile app. A `.tsx` file of the web
    // client is no input of it.
    assert.equal(ran.includes("pnpm run test:app"), !file.endsWith(".tsx"));
  }
});

test("a file outside the mobile app needs no native review", (context) => {
  for (const file of [
    "common/src/features/core/unused.ts",
    "client/touchpoints/mobile/src/app.test.ts",
  ]) {
    const { output } = check(mobileChange(context, file));
    assert.match(output, /- Native mobile review: not needed, /, file);
  }
});

test("a failed share receptor check fails the command", (context) => {
  const setup = mobileChange(context, "client/touchpoints/mobile/src/app.ts");
  const result = check(setup, {
    PNPM_FAIL: RECEPTOR_CHECK.replace("pnpm ", ""),
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /Share receptor imports failed: /);
  assert.doesNotMatch(result.output, /All applicable checks passed/);
});
