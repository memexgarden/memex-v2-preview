import type {
  ContentEntityReference,
  ContentReferences,
} from "@app/common/features/page-interactions/types";

interface ReadContent {
  references: ContentReferences;
  rootReferenceIds?: string[];
  rootReferences?: ContentEntityReference[];
}

/**
 * The notes and highlights that this app deleted. A read that started before
 * the delete still returns them, so they are taken out of its result.
 */
export class DeletedContent {
  private readonly ids = new Set<string>();

  add(ids: Iterable<string>): void {
    for (const id of ids) this.ids.add(id);
  }

  /** The delete failed, so reads can show the content again. */
  forget(ids: Iterable<string>): void {
    for (const id of ids) this.ids.delete(id);
  }

  removeFrom<Read extends ReadContent>(read: Read): Read {
    const { references } = read;
    if (!references.contentEntities.some(({ id }) => this.ids.has(id))) {
      return read;
    }
    const isKept = ({ id }: { id: string }) => !this.ids.has(id);
    const keptIds = (ids?: string[]) => ids?.filter((id) => !this.ids.has(id));
    return {
      ...read,
      rootReferenceIds: keptIds(read.rootReferenceIds),
      rootReferences: read.rootReferences?.filter(isKept),
      references: {
        ...references,
        contentEntities: references.contentEntities.filter(isKept),
        rootReferenceIds: keptIds(references.rootReferenceIds),
        referencesByContentEntityId:
          references.referencesByContentEntityId &&
          Object.fromEntries(
            Object.entries(references.referencesByContentEntityId)
              .filter(([id]) => !this.ids.has(id))
              .map(([id, row]) => [
                id,
                {
                  ...row,
                  contentEntityIds: row.contentEntityIds.filter(isKept),
                },
              ]),
          ),
      },
    };
  }
}
