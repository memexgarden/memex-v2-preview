import { RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX } from "./constants";
const OVERFLOW_TOLERANCE_PX = 1;

const getElementContentHeight = (element: HTMLElement): number => {
  const measuredHeight = Math.max(
    element.scrollHeight,
    element.offsetHeight,
    element.getBoundingClientRect().height,
  );

  return Number.isFinite(measuredHeight) ? measuredHeight : 0;
};

const getCollapsedContentHeightForOverflow = (
  contentHeight: number,
  collapsedContentHeight = RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
): number | null =>
  contentHeight - collapsedContentHeight > OVERFLOW_TOLERANCE_PX
    ? collapsedContentHeight
    : null;

export const getResultCardTextClampHeight = ({
  textElement,
}: {
  textElement?: HTMLElement | null;
  hasMedia: boolean;
}): number | null => {
  if (!textElement) {
    return null;
  }

  return getCollapsedContentHeightForOverflow(
    getElementContentHeight(textElement),
  );
};
