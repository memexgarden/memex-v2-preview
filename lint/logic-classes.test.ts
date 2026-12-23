import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";

const extending = (base: string, source: string) =>
  `${source}\nexport class Notes extends ${base}<Deps, State> {\n  async load() { await this.deps.api.get(); this.deps.cache.set(1); }\n}\n`;

test("finds a UI Logic class through base classes of other files", async (context) => {
  const core = "client/src/features/core/logic";
  const rpc = "client/src/features/rpc/logic";
  const direct = "client/src/features/notes/logic/direct.ts";
  const reported = {
    imported: extending(
      "LogicWithRpc",
      'import { LogicWithRpc } from "../../rpc/logic/logic-with-rpc.js";',
    ),
    alias: extending(
      "LogicWithRpc",
      "import type { State } from '@/features/rpc/types'\nimport {\n  Rpc as Other, // The base class.\n  LogicWithRpc,\n} from '@/features/rpc/logic/logic-with-rpc'",
    ),
    renamed: extending(
      "Base",
      'import { LogicWithRpc as Base } from "@/features/rpc/logic/logic-with-rpc";',
    ),
    "renamed-logic": extending(
      "Base",
      'import { Logic as Base } from "@/features/core/logic/logic";',
    ),
    "second-level": extending(
      "BackgroundService",
      'import { BackgroundService } from "@/features/rpc/logic/background-service";',
    ),
    default: extending(
      "Service",
      'import Service from "@/features/rpc/logic/background-service";',
    ),
    "re-exported": extending(
      "Remote",
      'import { Remote } from "@/features/rpc/logic";',
    ),
    "re-exported-all": extending(
      "LogicWithRpc",
      'import { LogicWithRpc } from "@/features/rpc/logic";',
    ),
    "exported-alias": extending(
      "Exposed",
      'import { Exposed } from "@/features/rpc/logic/exposed";',
    ),
    // The export gives the name to other files only.
    "exported-same-name": `${extending(
      "Parent",
      'import { Logic as Parent } from "@/features/core/logic/logic";\nclass Store {}',
    )}export { Store as Parent };\n`,
    // A rule that fails on the cycle reports nothing.
    "re-export-cycle": extending(
      "BackgroundService",
      'import { BackgroundService } from "@/features/rpc/logic/loop-a";',
    ),
    local: extending(
      "Local",
      'import { LogicWithRpc } from "@/features/rpc/logic/logic-with-rpc";\nclass Local<A, B> extends LogicWithRpc<A, B> {}',
    ),
  };
  const allowed = {
    store: extending(
      "Store",
      'import { Store } from "@/features/core/logic/store";',
    ),
    "logic-store": extending(
      "LogicStateStore",
      'import { LogicStateStore } from "@/features/core/logic/store";',
    ),
    "outside-package": extending(
      "Service",
      'import { Service } from "outside";',
    ),
    missing: extending(
      "Service",
      'import { Service } from "@/features/rpc/logic/missing";',
    ),
    cycle: extending("A", 'import { A } from "@/features/rpc/logic/cycle-a";'),
  };
  const background = extending(
    "LogicWithRpc",
    'import { LogicWithRpc } from "@/features/rpc/logic/logic-with-rpc";',
  );
  const files = Object.entries({ ...reported, ...allowed }).map(
    ([name, code]) => [`client/src/features/notes/ui/${name}.ts`, code],
  );
  const problems = await lint(context, {
    ...Object.fromEntries(files),
    // A background Logic has no page that closes.
    "client/src/features/notes/logic/notes-background.ts": background,
    "client/src/features/notes/background/notes-background.ts": background,
    // A direct subclass is checked in each folder.
    [direct]: extending(
      "Logic",
      'import { Logic } from "@/features/core/logic/logic";',
    ),
    [`${core}/logic.ts`]:
      "export abstract class Logic<Deps, State> extends LogicStateStore<State> {}\n",
    [`${core}/store.ts`]:
      "// class Store extends Logic {}\nexport class Store<Deps, State> {}\nexport class LogicStateStore<State> extends Store<State> {}\n",
    [`${rpc}/logic-with-rpc.ts`]:
      "import { Logic } from '@/features/core/logic/logic'\n\nexport abstract class LogicWithRpc<\n    Deps,\n    State extends object,\n    Plugins extends Record<string, () => void> = Record<string, never>,\n>\n    extends Logic<Deps, State>\n    implements Rpc<Plugins>\n{}\n",
    [`${rpc}/background-service.tsx`]:
      'import { LogicWithRpc } from "./logic-with-rpc.js";\nexport default class Named extends LogicWithRpc<any, any> {}\nexport class BackgroundService extends LogicWithRpc<any, any> {}\n',
    [`${rpc}/index.ts`]:
      'export { BackgroundService as Remote } from "./background-service.js";\nexport * from "./store.js";\nexport * from "./logic-with-rpc.js";\n',
    [`${rpc}/exposed.ts`]:
      'import { LogicWithRpc } from "./logic-with-rpc.js";\nclass Internal extends LogicWithRpc<any, any> {}\nexport { Internal as Exposed };\n',
    [`${rpc}/loop-a.ts`]: 'export * from "./loop-b.js";\n',
    [`${rpc}/loop-b.ts`]:
      'export * from "./loop-a.js";\nexport * from "./background-service.js";\n',
    [`${rpc}/cycle-a.ts`]:
      'import { B } from "./cycle-b.js";\nexport class A extends B {}\n',
    [`${rpc}/cycle-b.ts`]:
      'import { A } from "./cycle-a.js";\nexport class B extends A {}\n',
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith("(logic-signal)")),
    [
      direct,
      ...Object.keys(reported).map(
        (name) => `client/src/features/notes/ui/${name}.ts`,
      ),
    ]
      .map((file) => `${file}: architecture(logic-signal)`)
      .toSorted(),
  );
});
