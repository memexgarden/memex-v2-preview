/**
 * Lint rules for the UI Logic integration tests, the black box tests, and the
 * screen captures described in docs/agents/testing.md. They use the standard ESLint rule API,
 * like the architecture and stack plugins.
 */
import {
  describeFile,
  importVisitors,
  isListed,
  resolveImport,
} from "./paths.ts";
import type { FileDescription } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  MemberExpression,
  Plugin,
  Rule,
  TestingOptions,
} from "./plugin-types.ts";

const DOC = "See docs/agents/testing.md";
const TEST_DOUBLES = [
  "mock",
  "doMock",
  "unmock",
  "spyOn",
  "fn",
  "mocked",
  "hoisted",
  "stubGlobal",
  "stubEnv",
];
const TEST_FUNCTIONS = ["it", "test", "describe"];

const BLACK_BOX_DOC = "See docs/agents/testing.md (Black box tests)";
const SCREENS_DOC = "See docs/agents/ui-screens.md";
const SCREENS_ROLE = "screens";
const ACCESSIBLE_LOCATOR_METHODS = [
  "getByRole",
  "getByLabel",
  "getByText",
  "getByPlaceholder",
  "getByAltText",
  "getByTitle",
];
/** The methods that find elements by markup, CSS, XPath, or test IDs. */
const MARKUP_LOCATOR_METHODS = [
  "getByTestId",
  "locator",
  "frameLocator",
  "$",
  "$$",
  "$eval",
  "$$eval",
];
/** The methods that change or read the page from inside. */
const INSIDE_METHODS = [
  "route",
  "routeFromHAR",
  "routeWebSocket",
  "unroute",
  "unrouteAll",
  "evaluate",
  "evaluateHandle",
  "addInitScript",
  "exposeFunction",
  "exposeBinding",
  "storageState",
];

const E2E_PACKAGES = new Set(["e2e", "@e2e-dev/web", "@e2e-dev/mobile"]);
const E2E_PAGE_OBJECT_PACKAGES = new Set([...E2E_PACKAGES, "@e2e-dev/core"]);

function normalizePath(filename: string): string {
  return filename.replaceAll("\\", "/");
}

function e2eRelativePath(filename: string): string | null {
  const match = normalizePath(filename).match(/(?:^|\/)testing\/e2e\/(.*)$/);
  return match ? (match[1] ?? null) : null;
}

function e2eKind(
  relative: string,
): "scenario" | "pageObject" | "invalidScenario" | "invalidPageObject" | null {
  if (relative.startsWith("scenarios/")) {
    return relative.endsWith(".e2e.ts") ? "scenario" : "invalidScenario";
  }
  if (relative.startsWith("page-objects/")) {
    return relative.endsWith("-page-object.ts")
      ? "pageObject"
      : "invalidPageObject";
  }
  return null;
}

const GLOBAL_FETCH_HOSTS = new Set(["globalThis", "window", "self"]);

/**
 * A `*.screens.ts` file takes the screenshots of the UI review. It checks
 * nothing, so it may seed rows through the API, but only with the screens
 * helper.
 */
const isScreensFile = (file: FileDescription) =>
  /\.screens\.[cm]?[jt]sx?$/.test(file.file);

/** UI Logic and its LogicPlugins live in a feature's `ui/` directory. */
function isUiLogic(file: FileDescription | null): file is FileDescription {
  return (
    file?.role === "ui" &&
    (file.base.endsWith("-logic") || file.base.endsWith("-plugin"))
  );
}

const uiLogicTested: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Retired file-pairing rule retained for existing configurations.",
    },
    schema: [],
    messages: {},
  },
  create() {
    return {};
  },
};

const logicTests: Rule<TestingOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Application integration tests keep real internals; pure and backend entries need no UI Logic wrapper.",
    },
    schema: [{ type: "object" }],
    messages: {
      double:
        "Do not use vi.{{name}} in an application integration test. Keep real internals and use fixture transport controls for timing and connection failures. " +
        DOC +
        ".",
      concurrent:
        "Do not run application integration tests concurrently. The fixture's automatic cleanup needs one test at a time in a file. " +
        DOC +
        ".",
      import:
        "An application integration test must not import '{{source}}'. Keep real internals and use the application fixture. " +
        DOC +
        ".",
      fixture:
        "A UI Logic test must build its Logic with {{fixture}}. " + DOC + ".",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const filename = context.filename ?? context.getFilename();
    const file = describeFile(filename);
    if (!file?.isTestFile) {
      return {};
    }

    const requiresUiFixture = isUiLogic(file);
    const fixture = options.fixtureName ?? "setupLogicTest";
    const isFixtureFile = (source: string) => {
      const target = resolveImport(filename, source);
      const described = target ? describeFile(target) : null;
      return (
        described !== null && isListed(described, [options.fixtureFile ?? ""])
      );
    };
    const isForbiddenImport = (source: string) => {
      if (
        (options.forbiddenPackages ?? []).includes(source) &&
        (source !== "server/testing" || requiresUiFixture)
      ) {
        return true;
      }
      const target = resolveImport(filename, source);
      const described = target ? describeFile(target) : null;
      return (
        described !== null && isListed(described, options.forbiddenFiles ?? [])
      );
    };

    let usesFixture = false;
    let usesApplication = false;
    const problems: Parameters<typeof context.report>[0][] = [];
    return {
      ...importVisitors((node, source, names) => {
        if (isFixtureFile(source)) {
          usesApplication = true;
          if ((names ?? []).includes(fixture)) {
            usesFixture = true;
          }
        }
        const target = resolveImport(filename, source);
        const described = target ? describeFile(target) : null;
        if (
          source === "server/testing" ||
          (described && isListed(described, ["features/core/tests/api.ts"]))
        ) {
          usesApplication = true;
        }
        if (
          isForbiddenImport(source) ||
          /(?:^|\/)fake-[^/]*-(?:service|logic|storage)(?:\.[cm]?[jt]s)?$/.test(
            source,
          )
        ) {
          problems.push({
            node,
            messageId: "import",
            data: { source, fixture },
          });
        }
      }),
      MemberExpression(node: MemberExpression) {
        if (node.object.type !== "Identifier" || node.computed) {
          return;
        }
        const object = node.object.name ?? "";
        const property = node.property.name ?? "";
        if (object === "vi" && TEST_DOUBLES.includes(property)) {
          problems.push({
            node,
            messageId: "double",
            data: { name: property },
          });
        }
        if (TEST_FUNCTIONS.includes(object) && property === "concurrent") {
          problems.push({ node, messageId: "concurrent" });
        }
      },
      "Program:exit"(node) {
        if (requiresUiFixture || usesApplication) {
          for (const problem of problems) {
            context.report(problem);
          }
        }
        if (requiresUiFixture && !usesFixture) {
          context.report({ node, messageId: "fixture", data: { fixture } });
        }
      },
    };
  },
};

const blackBoxTests: Rule<TestingOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Black box scenarios in testing/e2e/ use only the client, and screen captures live in screens/ and use the browser test fixture.",
    },
    schema: [{ type: "object" }],
    messages: {
      location:
        "A screens file (*.screens.ts) lives in a feature's screens/ directory. " +
        SCREENS_DOC +
        ".",
      folder:
        "A screens/ directory holds only screens files (*.screens.ts). Put another file in the directory of its role. " +
        SCREENS_DOC +
        ".",
      fixture:
        "A screens file must take `test` from {{fixture}}, so that each capture gets its own backend. " +
        SCREENS_DOC +
        ".",
      import:
        "A screens file must not import '{{source}}'. Use the browser test fixture and the screens helper. " +
        SCREENS_DOC +
        ".",
      check:
        "A page object does not check. The test checks with `expect`, and a step that must wait uses `waitFor()`. " +
        BLACK_BOX_DOC +
        ".",
      markup:
        "Find elements by role, label, or text, as a user does. '{{name}}' depends on the page's markup or on test IDs. " +
        BLACK_BOX_DOC +
        ".",
      inside:
        "'{{name}}' changes or reads the page from inside, which a user cannot do. " +
        BLACK_BOX_DOC +
        ".",
      wait:
        "Do not wait for a fixed time. Wait for what a user waits for, such as the heading of the next page. " +
        BLACK_BOX_DOC +
        ".",
      e2eFolder:
        "Put only *.e2e.ts files in testing/e2e/scenarios/ and *-page-object.ts files in testing/e2e/page-objects/. " +
        BLACK_BOX_DOC +
        ".",
      e2eImport:
        "An E2E scenario or page object must not import '{{source}}'. Keep implementation imports and setup helpers inside testing/e2e/fixtures.ts. " +
        BLACK_BOX_DOC +
        ".",
      scenarioLocator:
        "Move '{{name}}' into a page object under testing/e2e/page-objects/ so scenarios stay decoupled from screen structure. " +
        BLACK_BOX_DOC +
        ".",
      e2eFetch:
        "Do not call fetch() directly in an E2E scenario or page object. Move prerequisite setup into testing/e2e/fixtures.ts. " +
        BLACK_BOX_DOC +
        ".",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const filename = context.filename ?? context.getFilename();
    const e2eRelative = e2eRelativePath(filename);
    if (e2eRelative !== null) {
      const kind = e2eKind(e2eRelative);
      if (!kind) {
        return {};
      }
      if (kind === "invalidScenario" || kind === "invalidPageObject") {
        return {
          Program(node) {
            context.report({ node, messageId: "e2eFolder" });
          },
        };
      }
      const checkE2eImport = (
        node: Parameters<Parameters<typeof importVisitors>[0]>[0],
        source: string,
        names: (string | undefined)[] | null,
      ) => {
        if (kind === "pageObject") {
          if (source === "e2e" && (names ?? []).includes("expect")) {
            context.report({ node, messageId: "check" });
            return;
          }
          if (E2E_PAGE_OBJECT_PACKAGES.has(source)) {
            return;
          }
        } else if (E2E_PACKAGES.has(source)) {
          return;
        }
        const target = resolveImport(filename, source);
        const targetRelative = target ? e2eRelativePath(target) : null;
        if (targetRelative && e2eKind(targetRelative) === "pageObject") {
          return;
        }
        if (
          kind === "scenario" &&
          targetRelative !== null &&
          /^fixtures\.[cm]?[jt]s$/.test(targetRelative)
        ) {
          return;
        }
        context.report({ node, messageId: "e2eImport", data: { source } });
      };
      return {
        ...importVisitors(checkE2eImport),
        ImportExpression(node) {
          if (node.source.type === "Literal") {
            checkE2eImport(node, node.source.value, null);
          } else {
            context.report({
              node,
              messageId: "e2eImport",
              data: { source: "<dynamic>" },
            });
          }
        },
        CallExpression(node: CallExpression) {
          const callee = node.callee;
          if (callee.type === "Identifier" && callee.name === "fetch") {
            context.report({ node, messageId: "e2eFetch" });
            return;
          }
          if (callee.type !== "MemberExpression" || callee.computed) {
            return;
          }
          const name = callee.property?.name ?? "";
          if (
            name === "fetch" &&
            callee.object?.type === "Identifier" &&
            GLOBAL_FETCH_HOSTS.has(callee.object.name ?? "")
          ) {
            context.report({ node, messageId: "e2eFetch" });
            return;
          }
          if (
            callee.object?.type === "MemberExpression" &&
            !callee.object.computed &&
            callee.object.property?.name === "request"
          ) {
            context.report({ node, messageId: "e2eFetch" });
            return;
          }
          if (name === "waitForTimeout") {
            context.report({ node, messageId: "wait" });
          } else if (INSIDE_METHODS.includes(name)) {
            context.report({ node, messageId: "inside", data: { name } });
          } else if (MARKUP_LOCATOR_METHODS.includes(name)) {
            context.report({ node, messageId: "markup", data: { name } });
          } else if (
            kind === "scenario" &&
            ACCESSIBLE_LOCATOR_METHODS.includes(name)
          ) {
            context.report({
              node,
              messageId: "scenarioLocator",
              data: { name },
            });
          }
        },
      };
    }

    // Outside testing/e2e/, the rule checks only the screen captures. A
    // project can keep old Playwright specs and page objects in a feature's
    // black-box-tests/ directory, and the rule leaves them alone.
    const file = describeFile(filename);
    const fixture = options.fixtureFile ?? "";
    const screensHelper = options.screensFile ?? "";
    if (
      !file ||
      isListed(file, options.exemptFiles ?? []) ||
      isListed(file, [fixture])
    ) {
      return {};
    }
    if (!isScreensFile(file)) {
      return file.role === SCREENS_ROLE
        ? {
            Program(node) {
              context.report({ node, messageId: "folder" });
            },
          }
        : {};
    }

    let usesFixture = false;
    let reportedFixture = false;
    return {
      Program(node) {
        if (file.role !== SCREENS_ROLE) {
          context.report({ node, messageId: "location" });
        }
      },
      ...importVisitors((node, source, names) => {
        if (source === "@playwright/test") {
          if ((names ?? []).includes("test")) {
            context.report({ node, messageId: "fixture", data: { fixture } });
            reportedFixture = true;
          }
          return;
        }
        const target = resolveImport(filename, source);
        const described = target ? describeFile(target) : null;
        if (described && isListed(described, [fixture])) {
          if ((names ?? []).includes("test")) {
            usesFixture = true;
          }
          return;
        }
        if (described && isListed(described, [screensHelper])) {
          return;
        }
        context.report({ node, messageId: "import", data: { source } });
      }),
      CallExpression(node: CallExpression) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) {
          return;
        }
        const name = callee.property?.name ?? "";
        if (name === "waitForTimeout") {
          context.report({ node, messageId: "wait" });
        } else if (INSIDE_METHODS.includes(name)) {
          context.report({ node, messageId: "inside", data: { name } });
        } else if (MARKUP_LOCATOR_METHODS.includes(name)) {
          context.report({ node, messageId: "markup", data: { name } });
        }
      },
      "Program:exit"(node) {
        if (!usesFixture && !reportedFixture) {
          context.report({ node, messageId: "fixture", data: { fixture } });
        }
      },
    };
  },
};

const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
/** "Nov 8", "November 8, 2026", "8 Nov", "2026-11-08", and "11/08/2026". */
const CALENDAR_DATE = new RegExp(
  `\\b${MONTH}\\.?\\s+\\d{1,2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b`,
);
const CLOCK_METHODS = ["setFixedTime", "setSystemTime"];

// `clock.install()` without a `time` starts the fake clock at the real time,
// so the date that the page shows still changes from day to day.
const setsClock = (name: string, options: AstNode | undefined) =>
  CLOCK_METHODS.includes(name) ||
  (name === "install" &&
    (options?.properties ?? []).some(
      (member) => (member.key?.name ?? member.key?.value) === "time",
    ));

function isExpectChain(node: AstNode | undefined): boolean {
  let current = node;
  while (current?.type === "MemberExpression") {
    current = current.object;
  }
  if (current?.type !== "CallExpression") {
    return false;
  }
  const callee = current.callee;
  return (
    (callee?.type === "Identifier" && callee.name === "expect") ||
    (callee?.type === "MemberExpression" &&
      callee.object?.name === "expect" &&
      ["soft", "poll"].includes(callee.property?.name ?? ""))
  );
}

// A NUL in place of each value keeps a date pattern from matching across a
// value, so that `Nov ${day}` is not a fixed date.
function staticText(node: AstNode): string | null {
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral") {
    return (node.quasis ?? []).map((part) => part.value.raw).join("\0");
  }
  return null;
}

const noFixedDateInExpect: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A black box or API test builds the date in an expected value from today's date or a fixed clock.",
    },
    schema: [],
    messages: {
      fixed:
        "Build the expected date from today's date, or fix the date with page.clock.setFixedTime(). A fixed date passes only on the day it was written. " +
        BLACK_BOX_DOC +
        ".",
    },
  },
  create(context) {
    if (
      !/\.(?:(?:api-)?spec|e2e)\.[cm]?[jt]sx?$/.test(
        context.filename ?? context.getFilename(),
      )
    ) {
      return {};
    }

    const dates: AstNode[] = [];
    let freezesClock = false;
    return {
      CallExpression(node: CallExpression) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) {
          return;
        }
        const name = callee.property?.name ?? "";
        if (
          setsClock(name, node.arguments[0]) &&
          callee.object?.type === "MemberExpression" &&
          callee.object.property?.name === "clock"
        ) {
          freezesClock = true;
        }
        if (!isExpectChain(callee.object)) {
          return;
        }
        for (const argument of node.arguments) {
          const text = staticText(argument);
          if (text !== null && CALENDAR_DATE.test(text)) {
            dates.push(argument);
          }
        }
      },
      // A test that freezes the clock knows the date that the page shows.
      "Program:exit"() {
        if (!freezesClock) {
          for (const node of dates) {
            context.report({ node, messageId: "fixed" });
          }
        }
      },
    };
  },
};

const plugin: Plugin = {
  meta: { name: "testing" },
  rules: {
    "ui-logic-tested": uiLogicTested,
    "logic-tests": logicTests,
    "black-box-tests": blackBoxTests,
    "no-fixed-date-in-expect": noFixedDateInExpect,
  },
};

export default plugin;
