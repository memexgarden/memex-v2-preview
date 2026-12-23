import type { toJsxRuntime } from "hast-util-to-jsx-runtime";

// `hast` has only types, and they come with `hast-util-to-jsx-runtime`.
export type Nodes = Parameters<typeof toJsxRuntime>[0];
export type Root = Extract<Nodes, { type: "root" }>;
export type RootContent = Root["children"][number];
export type Element = Extract<RootContent, { type: "element" }>;
