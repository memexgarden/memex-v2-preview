/** Centers the open category, because the row scrolls on a phone. */
export function showOpenCategory(category: HTMLButtonElement | null): void {
  const viewport = category?.closest('[data-slot="scroll-area-viewport"]');
  if (!category || !viewport) return;
  const row = viewport.getBoundingClientRect();
  const { left, width } = category.getBoundingClientRect();
  viewport.scrollLeft += left + width / 2 - (row.left + row.width / 2);
}
