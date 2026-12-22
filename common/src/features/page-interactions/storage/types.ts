export interface ContentEntityRelationshipRow {
  source_id: string;
  target_id: string;
  relationship_type?: string | null;
}

// The arguments of a storage operation after its first parameter, which is
// the database client or the dependency object.
export type OperationArgs<Operation> = Operation extends (
  db: never,
  ...args: infer Args
) => unknown
  ? Args
  : never;
