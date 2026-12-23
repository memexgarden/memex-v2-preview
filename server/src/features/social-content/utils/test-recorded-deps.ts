const paths = new WeakMap<object, string>();

/**
 * A stand-in for the wide dependency objects of the enrichment handlers. Each
 * answer is keyed by its path, such as "services.twitter.fetchTweet". A call
 * without an answer throws, so a test names each outside call that it allows.
 * `calls` keeps the calls in order.
 */
export function createRecordedDeps({
  answers,
  values = {},
  events = [],
}: {
  answers: Record<string, unknown>;
  /** Plain members that are read and not called, such as "userId". */
  values?: Record<string, unknown>;
  events?: RecordedCall[];
}) {
  const describe = (value: unknown): unknown => {
    if (value instanceof Error) {
      return `${value.name}: ${value.message}`;
    }
    if (typeof value === "function") {
      return paths.has(value)
        ? `[${paths.get(value) || "deps"}]`
        : "[function]";
    }
    if (Array.isArray(value)) {
      return value.map(describe);
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, describe(item)]),
      );
    }
    return value;
  };

  const create = (path: string): unknown => {
    const children = new Map<string, unknown>();
    const target = (...args: unknown[]) => {
      if (!(path in answers)) {
        throw new Error(`The test has no answer for ${path}`);
      }
      events.push({ path, args: args.map(describe) });
      const answer = answers[path];
      return typeof answer === "function" ? answer(...args) : answer;
    };
    const proxy = new Proxy(target, {
      get(_target, property) {
        if (typeof property === "symbol" || property === "then") {
          return undefined;
        }
        const childPath = path ? `${path}.${property}` : property;
        if (childPath in values) {
          return values[childPath];
        }
        if (!children.has(childPath)) {
          children.set(childPath, create(childPath));
        }
        return children.get(childPath);
      },
      ownKeys: () => [],
    });
    paths.set(proxy, path);
    return proxy;
  };

  return {
    deps: create("") as never,
    calls: events,
    /** The paths in call order. */
    names: () => events.map((event) => event.path),
    /** The first argument of each call of `path`. */
    inputs: (path: string) =>
      events
        .filter((event) => event.path === path)
        .map((event) => event.args[0]),
  };
}

export interface RecordedCall {
  path: string;
  args: unknown[];
}
