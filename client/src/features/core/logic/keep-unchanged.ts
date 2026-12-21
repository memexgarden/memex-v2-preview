function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function entityId(value: unknown): unknown {
  if (!isPlainObject(value)) {
    return undefined;
  }
  const id = value["id"];
  return typeof id === "string" || typeof id === "number" ? id : undefined;
}

/**
 * Gives `next`, but where a part of `next` is equal to the same part of
 * `previous`, at any depth, it gives the object of `previous`. A cache write
 * then changes the identity of only the entities that changed. The tracked
 * state of `useLogicState` compares by identity, so a row that reads an
 * entity that did not change does not render again.
 *
 * It compares plain objects and arrays by their entries, and each other value
 * with `Object.is`. An array entry with a string or number `id` is compared
 * with the old entry of the same `id`, wherever that entry was. Server data is JSON, so it has no cycles.
 */
export function keepUnchanged<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) {
    return next;
  }
  if (Array.isArray(previous) && Array.isArray(next)) {
    let same = previous.length === next.length;
    // A list of entities can change its order. Without the match by ID, each
    // entity after a moved one would get a new object.
    const previousById = new Map<unknown, unknown>();
    for (const entry of previous as unknown[]) {
      const id = entityId(entry);
      if (id !== undefined) {
        previousById.set(id, entry);
      }
    }
    const merged = next.map((entry: unknown, index) => {
      const id = entityId(entry);
      const match =
        id !== undefined && previousById.has(id)
          ? previousById.get(id)
          : previous[index];
      const kept = keepUnchanged(match, entry);
      if (kept !== previous[index]) {
        same = false;
      }
      return kept;
    });
    return (same ? previous : merged) as T;
  }
  if (isPlainObject(previous) && isPlainObject(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(previous).length;
    const merged: Record<string, unknown> = {};
    for (const key of keys) {
      const kept = keepUnchanged(previous[key], next[key]);
      if (!Object.hasOwn(previous, key) || kept !== previous[key]) {
        same = false;
      }
      merged[key] = kept;
    }
    return (same ? previous : merged) as T;
  }
  return next;
}

/**
 * Puts each entity into a map by its ID with `keepUnchanged`. It gives the old
 * map when no entity changed, so that `setState` sends no change.
 */
export function mergeById<Entity>(
  previous: Readonly<Record<string, Entity>>,
  entities: Readonly<Record<string, Entity>>,
): Readonly<Record<string, Entity>> {
  let changed = false;
  const merged: Record<string, Entity> = { ...previous };
  for (const [id, entity] of Object.entries(entities)) {
    const kept = keepUnchanged(previous[id], entity);
    if (kept !== previous[id] || !Object.hasOwn(previous, id)) {
      changed = true;
    }
    merged[id] = kept;
  }
  return changed ? merged : previous;
}

/** Removes IDs from a map. It gives the old map when it has none of them. */
export function removeIds<Entity>(
  previous: Readonly<Record<string, Entity>>,
  ids: Iterable<string>,
): Readonly<Record<string, Entity>> {
  let merged: Record<string, Entity> | null = null;
  for (const id of ids) {
    if (Object.hasOwn(previous, id)) {
      merged ??= { ...previous };
      delete merged[id];
    }
  }
  return merged ?? previous;
}
