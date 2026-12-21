import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  OVERRIDE,
  argAfter,
  commitAll,
  firstCall,
  git,
  pack,
  repository,
  run,
  type Repo,
} from "./agent-review-fixtures.ts";

const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

/**
 * The pull request of the fixture adds `docs/agents/plan.md` and
 * `src/app.ts`, and an earlier review read it. Then `main` gets one commit,
 * which changes `file`, and the pull request merges `main` and adds a step to
 * the plan. With `shared`, the pull request adds a line at the start of
 * `file` and `main` adds `text` at its end, so the merge has no conflicts.
 * With `append`, only `main` adds `text` at the end of `file`, or creates it.
 */
async function mergedMain(
  context: TestContext,
  {
    file,
    text,
    shared,
    generated,
    append,
  }: {
    file: string;
    text: string;
    shared?: boolean;
    generated?: boolean;
    append?: boolean;
  },
) {
  const repo = await repository(context);
  const { directory } = repo;
  const target = path.join(directory, file);
  await mkdir(path.join(directory, "src"), { recursive: true });
  await writeFile(path.join(directory, "src/app.ts"), "export const a = 1;\n");
  if (shared) {
    await writeFile(
      target,
      `// From the pull request.\n${await readFile(target, "utf8")}`,
    );
  }
  if (generated) {
    await writeFile(
      path.join(directory, ".gitattributes"),
      `${file} linguist-generated\n`,
    );
  }
  const reviewed = commitAll(directory, "Add the app");
  git(directory, "switch", "--quiet", "-c", "main", repo.base);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(
    target,
    shared || append
      ? `${await readFile(target, "utf8").catch(() => "")}${text}`
      : text,
  );
  const main = commitAll(directory, "Change main");
  git(directory, "switch", "--quiet", "-");
  git(directory, ...identity, "merge", "--quiet", "--no-edit", main);
  await writeFile(
    path.join(directory, "docs/agents/plan.md"),
    `# The plan\n\n${OVERRIDE}\n\nA new step.\n`,
  );
  const head = commitAll(directory, "Add a step");
  const result = await run({
    repo: { ...repo, base: main } satisfies Repo,
    command: "claude",
    action: "synchronize",
    head,
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: "token",
      EARLIER_REVIEW: pack({
        head: reviewed,
        comment: 99,
        master: true,
        issues: [],
        reviewed,
        base: repo.base,
      }),
      FAKE_CLAUDE_OUTPUT: JSON.stringify({
        structured_output: { findings: [], earlier: [] },
      }),
    },
  });
  return {
    directory,
    base: repo.base,
    main,
    reviewed,
    head,
    output: result.output,
    prompt: argAfter(firstCall(result).args, "-p"),
  };
}

test("a merge of main that changes no file of the pull request keeps the review on the new changes", async (context) => {
  const x = await mergedMain(context, { file: "other.txt", text: "main\n" });
  const from = x.prompt.match(/Start with `git diff --stat (\w+) /)?.[1];
  assert.ok(from, x.prompt);
  assert.notEqual(from, x.main);
  assert.notEqual(from, x.reviewed);
  assert.equal(
    git(x.directory, "diff", "--name-only", from, x.head),
    "docs/agents/plan.md",
  );
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
  assert.ok(x.prompt.includes(`git log --stat ${from}..${x.head}`), x.prompt);
  assert.match(
    x.output,
    new RegExp(
      `in the changes after ${x.reviewed}, because each model read each change up to ${x.reviewed.slice(0, 7)}, and ${FOCUSED}: its commits`,
    ),
  );
  assert.doesNotMatch(x.prompt, /\{\{/);
});

const FOCUSED = "this is a focused review after a merge of the base branch";

test("a merge of main that changes a document of the agents checks the new changes and each change against it", async (context) => {
  const x = await mergedMain(context, {
    file: "docs/agents/setup.md",
    text: "from main\n",
  });
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes(
      `change these documents of the agents:\n\n- "docs/agents/setup.md"\n\nCheck each change from ${x.main} to ${x.head} against them`,
    ),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes(
      `Do not check the changes up to ${x.reviewed} for other problems.`,
    ),
    x.prompt,
  );
  assert.match(
    x.output,
    new RegExp(
      `in the changes after ${x.reviewed}, because each model read each change up to ${x.reviewed.slice(0, 7)}, and ${FOCUSED}: .*, and they change docs/agents/setup.md`,
    ),
  );
  assert.doesNotMatch(x.prompt, /\{\{/);
});

test("a merge of main that changes a document of the agents that the pull request changes too rereads it and checks each change against it", async (context) => {
  const x = await mergedMain(context, {
    file: "docs/agents/plan.md",
    text: "A decision from main.\n",
    shared: true,
  });
  assert.ok(
    x.prompt.includes(
      `or the merge has conflicts in them:\n\n- "docs/agents/plan.md"\n\n`,
    ),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes(
      `change these documents of the agents:\n\n- "docs/agents/plan.md"\n\nCheck each change from ${x.main} to ${x.head} against them`,
    ),
    x.prompt,
  );
});

test("a merge of main that adds a rule of the review checks each change against that rule", async (context) => {
  const x = await mergedMain(context, {
    file: ".agents/review/project-rules.md",
    text: "\n### rule-from-main\n\nA rule that main adds.\n",
    append: true,
  });
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes(
      `the pull request or the merged base branch changed these rules of the review: \`rule-from-main\`. Check each change from ${x.main} to ${x.head} against these rules`,
    ),
    x.prompt,
  );
  assert.match(
    x.output,
    new RegExp(`${FOCUSED}: .*, and the rules rule-from-main changed`),
  );
  assert.doesNotMatch(x.prompt, /\{\{/);
});

const SHARED = "scripts/github-repository.ts";

test("a merge of main that changes a generated file of the pull request keeps the review on the new changes", async (context) => {
  const x = await mergedMain(context, {
    file: SHARED,
    text: "// From main.\n",
    shared: true,
    generated: true,
  });
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
  assert.doesNotMatch(x.prompt, /also change these files of the pull request/);
  assert.match(
    x.output,
    new RegExp(
      `in the changes after ${x.reviewed}, because each model read each change up to ${x.reviewed.slice(0, 7)}, and ${FOCUSED}: its commits change no file of the pull request that is not generated`,
    ),
  );
});

test("a merge of main that changes a file of the pull request reads the new changes and each change of that file", async (context) => {
  const x = await mergedMain(context, {
    file: SHARED,
    text: "// From main.\n",
    shared: true,
  });
  const from = x.prompt.match(/Start with `git diff --stat (\w+) /)?.[1];
  assert.ok(from, x.prompt);
  assert.notEqual(from, x.main);
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes(
      `also change these files of the pull request, or the merge has conflicts in them:\n\n- ${JSON.stringify(SHARED)}\n\nIn these files, look for new problems in each change from ${x.main} to ${x.head}`,
    ),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes(`git diff ${x.main} ${x.head} -- <file>`),
    x.prompt,
  );
  assert.match(
    x.output,
    new RegExp(
      `in the changes after ${x.reviewed}, because each model read each change up to ${x.reviewed.slice(0, 7)}, and ${FOCUSED}: its commits change ${SHARED}, which the pull request changes too`,
    ),
  );
  assert.doesNotMatch(x.prompt, /\{\{/);
});

test("a merge of main that has conflicts reads each change of the conflicting files again", async (context) => {
  const repo = await repository(context);
  const { directory } = repo;
  await mkdir(path.join(directory, "x"), { recursive: true });
  await writeFile(path.join(directory, "x/y"), "from the pull request\n");
  const reviewed = commitAll(directory, "Add x/y");
  // `main` adds a file where the pull request has a folder. The pull request
  // resolves the conflict with a move of its file to z/y.
  git(directory, "switch", "--quiet", "-c", "main", repo.base);
  await writeFile(path.join(directory, "x"), "from main\n");
  const main = commitAll(directory, "Add x");
  await mkdir(path.join(directory, "z"), { recursive: true });
  await writeFile(path.join(directory, "z/y"), "from the pull request\n");
  const resolved = commitAll(directory, "Resolve");
  const merge = git(
    directory,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit-tree",
    `${resolved}^{tree}`,
    "-p",
    reviewed,
    "-p",
    main,
    "-m",
    "Merge main",
  );
  git(directory, "switch", "--quiet", "--detach", merge);
  await writeFile(path.join(directory, "z/y"), "changed\n");
  const head = commitAll(directory, "Change z/y");
  const result = await run({
    repo: { ...repo, base: main },
    command: "claude",
    action: "synchronize",
    head,
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: "token",
      EARLIER_REVIEW: pack({
        head: reviewed,
        comment: 99,
        master: true,
        issues: [],
        reviewed,
        base: repo.base,
      }),
      FAKE_CLAUDE_OUTPUT: JSON.stringify({
        structured_output: { findings: [], earlier: [] },
      }),
    },
  });
  const prompt = argAfter(firstCall(result).args, "-p");
  assert.match(
    result.output,
    new RegExp(
      `in the changes after ${reviewed}, because .*${FOCUSED}: .*, the merge has conflicts in `,
    ),
  );
  assert.ok(prompt.includes(`It merges ${main} into ${reviewed}`), prompt);
  assert.match(prompt, /The merge has conflicts in "x/);
  assert.match(prompt, /include the resolution of the pull request/);
  assert.ok(
    prompt.includes(`each change from ${main} to ${head}, also in text`),
    prompt,
  );
});

async function sameHead(
  context: TestContext,
  { textChanged, otherBase }: { textChanged?: boolean; otherBase?: boolean },
) {
  const repo = await repository(context);
  const { directory } = repo;
  await mkdir(path.join(directory, "src"), { recursive: true });
  await writeFile(path.join(directory, "src/app.ts"), "export const a = 1;\n");
  const head = commitAll(directory, "Add the app");
  const result = await run({
    repo,
    command: "claude",
    action: "synchronize",
    head,
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: "token",
      EARLIER_REVIEW: pack({
        head,
        comment: 99,
        master: true,
        issues: [],
        reviewed: head,
        base: otherBase ? head : repo.base,
        textChanged,
      }),
      FAKE_CLAUDE_OUTPUT: JSON.stringify({
        structured_output: { findings: [], earlier: [] },
      }),
    },
  });
  return {
    base: repo.base,
    head,
    output: result.output,
    prompt: argAfter(firstCall(result).args, "-p"),
  };
}

test("a changed title or description on the same head limits the review to that text", async (context) => {
  const x = await sameHead(context, { textChanged: true });
  assert.ok(
    x.prompt.includes(
      `Each model of an earlier review read each change from ${x.base} to ${x.head}, with another title or description`,
    ),
    x.prompt,
  );
  assert.ok(
    x.prompt.includes("Do not report other problems in the changes."),
    x.prompt,
  );
  assert.doesNotMatch(x.prompt, /so this review looks for new problems/);
  assert.match(
    x.output,
    /check only the title and the description, because each model read this head, and only the title or the description changed/,
  );
  assert.doesNotMatch(x.prompt, /\{\{/);
});

for (const { name, options } of [
  { name: "the text did not change", options: {} },
  {
    name: "the merge base changed",
    options: { textChanged: true, otherBase: true },
  },
]) {
  test(`the same head reads each change when ${name}`, async (context) => {
    const x = await sameHead(context, options);
    assert.doesNotMatch(x.prompt, /another title or description/);
    assert.doesNotMatch(x.prompt, /so this review looks for new problems/);
    assert.match(x.output, /because the earlier review read the same head/);
  });
}

/**
 * The pull request and `main` both change the generated `coverage.json`, so
 * the merge has a conflict there. With `moved`, `main` also moves `a/` to `b/`
 * while the pull request adds `a/new` and `b/new`: git reports that conflict
 * only in its messages, not in its list of conflicting files.
 */
async function generatedConflict(context: TestContext, moved: boolean) {
  const repo = await repository(context);
  const { directory } = repo;
  await writeFile(
    path.join(directory, ".gitattributes"),
    "coverage.json linguist-generated\n",
  );
  await mkdir(path.join(directory, "a"), { recursive: true });
  await writeFile(path.join(directory, "a/one"), "one\n");
  const start = commitAll(directory, "Add a");
  await writeFile(path.join(directory, "coverage.json"), "pull request\n");
  if (moved) {
    await mkdir(path.join(directory, "b"), { recursive: true });
    await writeFile(path.join(directory, "a/new"), "new\n");
    await writeFile(path.join(directory, "b/new"), "new\n");
  }
  const reviewed = commitAll(directory, "Add coverage");
  git(directory, "switch", "--quiet", "-c", "main", start);
  await writeFile(path.join(directory, "coverage.json"), "main\n");
  if (moved) {
    git(directory, "mv", "a", "b");
  }
  const main = commitAll(directory, "Change main");
  git(directory, "switch", "--quiet", "--detach", reviewed);
  await writeFile(path.join(directory, "coverage.json"), "both\n");
  const resolved = commitAll(directory, "Resolve");
  const merge = git(
    directory,
    ...identity,
    "commit-tree",
    `${resolved}^{tree}`,
    "-p",
    reviewed,
    "-p",
    main,
    "-m",
    "Merge main",
  );
  git(directory, "switch", "--quiet", "--detach", merge);
  await mkdir(path.join(directory, "src"), { recursive: true });
  await writeFile(path.join(directory, "src/app.ts"), "export const a = 1;\n");
  const head = commitAll(directory, "Add the app");
  const result = await run({
    repo: { ...repo, base: main },
    command: "claude",
    action: "synchronize",
    head,
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: "token",
      EARLIER_REVIEW: pack({
        head: reviewed,
        comment: 99,
        master: true,
        issues: [],
        reviewed,
        base: start,
      }),
      FAKE_CLAUDE_OUTPUT: JSON.stringify({
        structured_output: { findings: [], earlier: [] },
      }),
    },
  });
  return {
    main,
    reviewed,
    output: result.output,
    prompt: argAfter(firstCall(result).args, "-p"),
  };
}

test("a merge of main whose conflicts are only in a generated file keeps the review on the new changes", async (context) => {
  const x = await generatedConflict(context, false);
  assert.doesNotMatch(x.output, /has conflicts/);
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
  const from = x.prompt.match(/Start with `git diff --stat (\w+) /)?.[1];
  assert.ok(from, x.prompt);
  assert.notEqual(from, x.main);
  assert.notEqual(from, x.reviewed);
});

test("a conflict that git reports only in its messages reads each change of its files again, also next to a generated conflict", async (context) => {
  const x = await generatedConflict(context, true);
  assert.match(
    x.output,
    new RegExp(`${FOCUSED}: .*the merge has conflicts in`),
  );
  assert.doesNotMatch(x.output, /conflicts in [^,]*coverage\.json/);
  assert.ok(
    x.prompt.includes(`It merges ${x.main} into ${x.reviewed}`),
    x.prompt,
  );
});

test("the local review stays incremental where CI reads each change again", async (context) => {
  const repo = await repository(context);
  const { directory } = repo;
  await mkdir(path.join(directory, "src"), { recursive: true });
  await writeFile(path.join(directory, "src/app.ts"), "export const a = 1;\n");
  const reviewed = commitAll(directory, "Add the app");
  await mkdir(path.join(directory, "docs/agents/project"), { recursive: true });
  await writeFile(
    path.join(directory, "docs/agents/project/review-exceptions.md"),
    "# Review exceptions\n",
  );
  const head = commitAll(directory, "Add the list of review exceptions");
  const review = (env: Record<string, string>) =>
    run({
      repo,
      command: "claude",
      action: "synchronize",
      head,
      env: {
        CLAUDE_CODE_OAUTH_TOKEN: "token",
        EARLIER_REVIEW: pack({
          head: reviewed,
          comment: 99,
          master: true,
          issues: [],
          reviewed,
          base: repo.base,
        }),
        FAKE_CLAUDE_OUTPUT: JSON.stringify({
          structured_output: { findings: [], earlier: [] },
        }),
        ...env,
      },
    });
  const ci = await review({});
  assert.match(
    ci.output,
    /look for new problems in each change, because the list of review exceptions changed/,
  );
  const local = await review({ AGENT_REVIEW_LOCAL: "1" });
  assert.match(
    local.output,
    new RegExp(
      `in the changes after ${reviewed}, because each model read each change up to ${reviewed.slice(0, 7)}, and the list of review exceptions changed`,
    ),
  );
  assert.ok(
    argAfter(firstCall(local).args, "-p").includes(
      "so this review looks for new problems only after",
    ),
  );
});
