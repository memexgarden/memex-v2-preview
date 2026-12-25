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
 * the delete still returns them, so they are taken out of its result. A later
 * read is right: the same highlight can exist again, with the same ID.
 */
export class DeletedContent {
  private deleteCount = 0;
  private readonly deletedAt = new Map<string, number>();

  startRead(): number {
    return this.deleteCount;
  }

  startDelete(ids: Iterable<string>): void {
    for (const id of ids) this.deletedAt.set(id, Infinity);
  }

  finishDelete(ids: Iterable<string>): void {
    this.deleteCount += 1;
    for (const id of ids) this.deletedAt.set(id, this.deleteCount);
  }

  cancelDelete(ids: Iterable<string>): void {
    for (const id of ids) this.deletedAt.delete(id);
  }

  removeFrom<Read extends ReadContent>(read: Read, startedAt: number): Read {
    const { references } = read;
    const isKept = ({ id }: { id: string }) =>
      (this.deletedAt.get(id) ?? 0) <= startedAt;
    if (references.contentEntities.every(isKept)) return read;
    const keptIds = (ids?: string[]) => ids?.filter((id) => isKept({ id }));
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
              .filter(([id]) => isKept({ id }))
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
