/** The documents of all frames below the roots, with the frames in those frames. */
export function collectFrameDocuments(roots: ParentNode[]): Set<Document> {
  const documents = new Set<Document>();
  const collectFrames = (root: ParentNode): void => {
    for (const frame of root.querySelectorAll("iframe")) {
      const frameDocument = frame.contentDocument;
      if (!frameDocument || documents.has(frameDocument)) continue;
      documents.add(frameDocument);
      collectFrames(frameDocument);
    }
  };
  for (const root of roots) collectFrames(root);
  return documents;
}
