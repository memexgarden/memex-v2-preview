import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
const scopes = ["development", "testing", "review", "publishing", "deployment"];
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8" }).trimEnd();
const root = git("rev-parse", "--show-toplevel");
const marker = "template-version.json";

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function checkIndex(external) {
  const paths = git(
    "ls-files",
    "--cached",
    "-z",
    "--",
    marker,
    ":(icase).agents/project",
    ":(icase).agents/personal",
  ).split("\0");
  const instance = paths.includes(marker);
  for (const file of paths) {
    if (
      file &&
      file !== marker &&
      (external || !instance || !file.startsWith(".agents/project/"))
    ) {
      fail(`Keep ${file} out of this repository. See CONTRIBUTING.md.`);
    }
  }

  const changed = git(
    "diff",
    "--cached",
    "--name-only",
    "--no-renames",
    "-z",
  ).split("\0");
  if (!instance && changed.includes(marker)) {
    fail("Keep the template version record.");
  }
  const deleted = git(
    "diff",
    "--cached",
    "--no-renames",
    "--name-only",
    "--diff-filter=D",
    "-z",
  ).split("\0");
  const initializing =
    git("diff", "--cached", "--name-only", "--diff-filter=A", "--", marker) ===
    marker;
  const protectedPaths = changed.filter(
    (file) =>
      !(
        deleted.includes(file) &&
        (file === ".agents/core/example/remove-example.md" ||
          (initializing && file === ".agents/core/setup/start-project.md"))
      ) &&
      /^(AGENTS\.md$|\.agents\/core\/|\.agents\/skills\/(?:add-feature|sync-template)\/|scripts\/instructions\.mjs$)/i.test(
        file,
      ),
  );
  if (instance && protectedPaths.length) {
    // Sync can repair drift only with the exact contents at its pinned target.
    const file = git("rev-parse", "--git-path", "template-sync-target.json");
    if (existsSync(file)) {
      const target = JSON.parse(readFileSync(file, "utf8"));
      const version = JSON.parse(git("show", "HEAD:" + marker));
      if (
        version.template &&
        !target.finalizedHead &&
        target.template === version.template &&
        /^[0-9a-f]{40}$/.test(target.commit) &&
        spawnSync("git", [
          "--literal-pathspecs",
          "diff",
          "--cached",
          "--quiet",
          target.commit,
          "--",
          ...protectedPaths,
        ]).status === 0
      ) {
        return changed.filter(Boolean);
      }
    }
    fail(
      "Change shared instructions upstream. Use .agents/project/ for project rules.",
    );
  }
  return changed.filter(Boolean);
}

function projectDirectory() {
  const setting = spawnSync(
    "git",
    [
      "config",
      "--local",
      "--null",
      "--get-all",
      "template.projectInstructions",
    ],
    { encoding: "utf8" },
  );
  if (setting.status !== 0 && setting.status !== 1) {
    fail("Cannot read local Git configuration.");
  }
  const configured = setting.stdout.split("\0").slice(0, -1);
  if (configured.length > 1) {
    fail("Configure only one template.projectInstructions directory.");
  }
  return configured[0];
}

// Check existing parents too. A new guide must never be routed through a
// symlink into core or into another checkout.
function guide(directory, name, required = false) {
  const file = path.join(directory, name);
  let current = file;
  let stat = lstatSync(current, { throwIfNoEntry: false });
  const present = Boolean(stat);
  while (!stat) {
    current = path.dirname(current);
    stat = lstatSync(current, { throwIfNoEntry: false });
  }
  if (
    realpathSync(current) !== current ||
    (present
      ? !stat.isFile() || stat.nlink !== 1
      : required || !stat.isDirectory())
  ) {
    fail(
      `Expected a regular instruction file at ${file}. Check the configured path.`,
    );
  }
  return { file, present };
}

function resolveGuides(directory, args) {
  const trees = git("worktree", "list", "--porcelain", "-z")
    .split("\0")
    .filter((field) => field.startsWith("worktree "))
    .map((field) => field.slice("worktree ".length));
  const local = path.join(root, ".agents/project");
  const core = path.join(root, ".agents/core");
  const personal = path.join(trees[0], ".agents/personal");
  const external = directory !== undefined;
  const project = external ? path.normalize(directory) : local;
  if (external) {
    if (
      !path.isAbsolute(project) ||
      trees.some(
        (tree) => project === tree || project.startsWith(tree + path.sep),
      )
    ) {
      fail(
        "template.projectInstructions must be an absolute directory outside all product worktrees.",
      );
    }
    if (lstatSync(local, { throwIfNoEntry: false })) {
      fail("Choose either external or in-repository project instructions.");
    }
  }
  const entry = guide(project, "AGENTS.md", external);
  const preferences = guide(personal, "preferences.md");
  if (args[0] === "--target") {
    const area = args[1];
    if (
      args.length !== 2 ||
      ![...scopes, "project", "personal"].includes(area)
    ) {
      fail(
        "Choose a project area, project or personal. Core is never an extension target.",
      );
    }
    if (area === "personal") {
      return [preferences.file];
    }
    if (!external && !existsSync(path.join(root, marker))) {
      fail(
        "Initialize the project with start-project or connect a separate project repository first.",
      );
    }
    return [
      area === "project"
        ? entry.file
        : guide(project, area + "/AGENTS.md").file,
    ];
  }
  if (args.some((area) => !scopes.includes(area))) {
    fail(`Unknown instruction area. Choose from ${scopes.join(", ")}.`);
  }
  const selected = scopes.filter((area) => !args.length || args.includes(area));
  const matching = (layer) =>
    selected.map((area) => guide(layer, area + "/AGENTS.md"));
  return [
    guide(core, "AGENTS.md", true),
    ...matching(core),
    entry,
    ...matching(project),
    preferences,
  ]
    .filter((item) => item.present)
    .map((item) => item.file);
}

const directory = projectDirectory();
const args = process.argv.slice(2);
if (args[0] === "--check-index" || args[0] === "--verify") {
  resolveGuides(directory, []);
  const staged = checkIndex(directory !== undefined);
  // Both setup commands run once in the main checkout.
  const initializingIssues =
    existsSync(marker) &&
    staged.length > 0 &&
    staged.every((file) => file.startsWith(".beads/")) &&
    !git("ls-tree", "HEAD", "--", ".beads");

  if (
    args[0] === "--check-index" &&
    !initializingIssues &&
    !git("diff", "--cached", "--name-only", "--diff-filter=A", "--", marker)
  ) {
    execFileSync(process.execPath, ["scripts/change.mjs", "require"], {
      stdio: "inherit",
    });
  }
} else {
  for (const file of resolveGuides(directory, args)) {
    process.stdout.write(file + "\n");
  }
}
