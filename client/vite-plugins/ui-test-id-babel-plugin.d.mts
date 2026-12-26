/** A Babel plugin. Its `api` is the Babel instance that loads it. */
export default function createUiTestIdBabelPlugin(
  api: object,
  options?: { projectRoot?: string },
): { name: string; visitor: object };
