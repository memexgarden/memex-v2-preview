// What a review model can use: a list of environment variables, the reviewed
// checkout, and no settings, hooks, skills or servers of the pull request. The
// pull request can try to steer a model, so its programs enforce the limits.
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  CLAUDE_DENIED_TOOLS,
  CLAUDE_TOOLS,
  CREDENTIAL_FILES,
  reviewRoot,
  root,
} from "./agent-review-constants.ts";
import { git } from "./agent-review-shared.ts";

const PROCESS_VARIABLES = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TZ",
  "TMPDIR",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
];
const MODEL_VARIABLES = {
  claude: [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CONFIG_DIR",
  ],
  // The commands of Codex can read the environment of its sandbox process, so
  // no variable here can hold a login.
  codex: ["CODEX_HOME"],
};

// The configuration of the user can start other programs, and Git fails when
// the sandbox does not let it read that file.
const GIT_VARIABLES = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

/** The environment of a model process, without the tokens of other tools. */
export function modelEnvironment(
  model: keyof typeof MODEL_VARIABLES,
): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(
      [...PROCESS_VARIABLES, ...MODEL_VARIABLES[model]].flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    ),
    ...GIT_VARIABLES,
  };
}

const shellQuote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export function claudeAccessArgs(): string[] {
  const guard = [
    process.execPath,
    path.join(root, "scripts/agent-review-guard.ts"),
    reviewRoot(),
  ];
  const settings = {
    hooks: {
      PreToolUse: [
        {
          matcher: CLAUDE_TOOLS.join("|"),
          hooks: [
            { type: "command", command: guard.map(shellQuote).join(" ") },
          ],
        },
      ],
    },
  };
  return [
    // The settings, hooks, instructions and skills of the pull request are its
    // text, and those of the user can permit more reads.
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--settings",
    JSON.stringify(settings),
    // The guard permits each call, so without an answer from it the mode
    // refuses the call.
    "--permission-mode",
    "dontAsk",
    "--tools",
    CLAUDE_TOOLS.join(","),
    "--disallowedTools",
    ...CLAUDE_DENIED_TOOLS,
  ];
}

// The minimal profile of macOS does not have the Git of Homebrew or Xcode.
const MAC_PROGRAMS = [
  ...["/opt/homebrew", "/usr/local"].flatMap((directory) =>
    ["bin", "Cellar", "lib", "opt"].map((name) => path.join(directory, name)),
  ),
  "/Applications/Xcode.app",
  "/Library/Developer/CommandLineTools",
];

/**
 * The sandbox of Codex starts the Codex program again inside it, so it must
 * read the installation: the program, or the `node_modules` of its package.
 */
function codexInstallations(): string[] {
  const programs = (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((directory) => path.join(directory, "codex"))
    .filter((file) => path.isAbsolute(file) && existsSync(file))
    .map((file) => realpathSync(file));
  // The first program can be a script that starts the next one.
  return [
    ...new Set(
      programs.map((file) => {
        const at = file.indexOf("/node_modules/");
        return at === -1 ? file : file.slice(0, at + "/node_modules".length);
      }),
    ),
  ];
}

/** An inline table of TOML, whose values are TOML already. */
const table = (entries: [string, string][]) =>
  `{${entries.map(([key, value]) => `${JSON.stringify(key)}=${value}`).join(",")}}`;

export function codexAccessArgs(): string[] {
  const checkout = reviewRoot();
  // The history of a linked worktree is outside it.
  const history = git(
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  );
  const readable = [
    ...codexInstallations(),
    ...(process.platform === "darwin"
      ? MAC_PROGRAMS.filter((file) => existsSync(file))
      : []),
    ...(history.startsWith(checkout) ? [] : [history]),
  ];
  const files = table([
    [":minimal", '"read"'],
    ...readable.map((file): [string, string] => [file, '"read"']),
    [
      ":project_roots",
      table([
        [".", '"read"'],
        ...CREDENTIAL_FILES.map((file): [string, string] => [file, '"deny"']),
      ]),
    ],
  ]);
  return [
    "-c",
    'default_permissions="agent-review"',
    "-c",
    `permissions.agent-review.filesystem=${files}`,
    "-c",
    "permissions.agent-review.network.enabled=false",
    "-c",
    'web_search="disabled"',
    "-c",
    'shell_environment_policy.inherit="core"',
    "-c",
    `shell_environment_policy.set=${table(
      Object.entries(GIT_VARIABLES).map(([name, value]) => [
        name,
        JSON.stringify(value),
      ]),
    )}`,
    // AGENTS.md, hooks, rules and skills of the pull request are its text.
    "-c",
    "project_doc_max_bytes=0",
    "-c",
    "skills.include_instructions=false",
    "--ignore-rules",
    "--disable",
    "hooks",
    // This tool reads a file outside the sandbox.
    "--disable",
    "view_image",
  ];
}
