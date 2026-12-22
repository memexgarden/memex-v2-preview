// Rules for browser APIs that Memex uses only through its own wrapper.

/**
 * @param {{ rule: (message: string, create: (context: any) => object) => object, propertyName: (node: any) => unknown }} helpers
 */
export function browserApiRules({ rule, propertyName }) {
  return {
    "no-raw-resize-observer": rule(
      "Use observeResize from @/features/core/logic/observe-resize, not ResizeObserver.",
      (context) => ({
        NewExpression(node) {
          const { callee } = node;
          if (
            (callee.type === "Identifier" &&
              callee.name === "ResizeObserver") ||
            (callee.type === "MemberExpression" &&
              callee.object.type === "Identifier" &&
              ["window", "globalThis", "self"].includes(callee.object.name) &&
              propertyName(callee) === "ResizeObserver")
          ) {
            context.report({ node, messageId: "forbidden" });
          }
        },
      }),
    ),
    "no-abort-signal-any": rule(
      "Use combineSignals from @app/common/features/cancellation/combine-signals instead of AbortSignal.any (iOS 16.4 support).",
      (context) => ({
        'MemberExpression[object.name="AbortSignal"]'(node) {
          if (propertyName(node) === "any") {
            context.report({ node, messageId: "forbidden" });
          }
        },
      }),
    ),
  };
}
