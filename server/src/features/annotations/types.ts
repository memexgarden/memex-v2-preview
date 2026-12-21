export interface AnnotationsStorageInterface {
    listReferencedContentIds(annotationContentId: string): Promise<string[]>
}
