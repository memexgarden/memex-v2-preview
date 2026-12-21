import { lazy } from "react";

// The tag picker shows only after "Add tag", so its code loads then.
export const LazyTagPicker = lazy(async () => {
  const module = await import("./index");
  return { default: module.TagPicker };
});
