// The hook lives in `common`. Client code imports it from here, because the
// longer path of `common` makes files grow that are already over the size limit.
export * from "@app/common/features/core/logic/use-logic-state";
