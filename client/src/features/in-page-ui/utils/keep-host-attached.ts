/**
 * How often the host goes back into one page. A page that takes it out every
 * time must not keep the browser busy.
 */
const MAX_REATTACHMENTS = 20;

/**
 * Puts the host element back when the page takes it out. A page whose
 * framework renders the whole document drops elements it does not know, such
 * as X when it renders again after a failed hydration. The same element goes
 * back, so its shadow root and everything rendered in it stay alive.
 *
 * It stops when another element took over the host's id: that belongs to a
 * newer Memex runtime on the page. Returns a function that stops it.
 */
export function keepHostAttached(host: HTMLElement): () => void {
  const page = host.ownerDocument;
  let reattachments = 0;

  const observer = new MutationObserver(() => {
    if (host.isConnected || !page.documentElement) return;
    if (
      page.getElementById(host.id) != null ||
      reattachments >= MAX_REATTACHMENTS
    ) {
      observer.disconnect();
      return;
    }
    reattachments += 1;
    // The page may have replaced the root element itself.
    observePage();
    page.documentElement.appendChild(host);
  });
  const observePage = () => {
    observer.disconnect();
    // Only the top of the document: the host sits right under the root.
    observer.observe(page, { childList: true });
    observer.observe(page.documentElement, { childList: true });
  };

  observePage();
  return () => observer.disconnect();
}
