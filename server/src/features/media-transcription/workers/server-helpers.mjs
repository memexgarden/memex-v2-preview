export function getSessionMediaUrlHost(session) {
  if (typeof session.mediaUrl !== "string" || session.mediaUrl.length === 0) {
    return null;
  }

  try {
    return new URL(session.mediaUrl).host;
  } catch {
    return null;
  }
}
