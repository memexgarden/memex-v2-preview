// The icon markup is the one YouTube renders inside these buttons on the live
// page (2026-12-19), without the path data.
const ICON =
  '<div aria-hidden="true" class="ytSpecButtonShapeNextIcon"><yt-icon><span class="yt-icon-shape"><div><svg viewBox="0 0 24 24" aria-hidden="true" style="pointer-events: none;"><path></path></svg></div></span></yt-icon></div>';

// Captured from live signed-in https://www.youtube.com/shorts/qO_k1cFiMBM DOM.
export function renderCapturedShortsDom(options?: {
  likePressed?: boolean;
  bookmarkPressed?: boolean;
  bookmarkAriaLabel?: string;
}) {
  const likePressed = options?.likePressed ? "true" : "false";
  const bookmarkPressed = options?.bookmarkPressed ? "true" : "false";
  const bookmarkLabel =
    options?.bookmarkAriaLabel ?? (options?.bookmarkPressed ? "Saved" : "Save");

  document.body.innerHTML = `
<ytd-shorts>
<ytd-reel-video-renderer id="reel-video-renderer">
<ytd-reel-player-overlay-renderer-cow>
<yt-reel-player-overlay-view-model>
<div class="ytReelPlayerOverlayViewModelActionsContainer">
<reel-action-bar-view-model class="ytwReelActionBarViewModelHost">
<like-button-view-model>
<toggle-button-view-model>
<button-view-model>
<label class="ytSpecButtonShapeWithLabelHost">
<button id="shorts-like-btn" aria-pressed="${likePressed}" aria-label="like this video along with 128 other people" aria-disabled="false">${ICON}</button>
<span>128</span>
</label>
</button-view-model>
</toggle-button-view-model>
</like-button-view-model>
<dislike-button-view-model>
<toggle-button-view-model>
<button aria-pressed="false" aria-label="Dislike this video">Dislike</button>
</toggle-button-view-model>
</dislike-button-view-model>
<button-view-model>
<button aria-label="View 1 comment">1</button>
</button-view-model>
<toggle-button-view-model>
<button-view-model>
<label class="ytSpecButtonShapeWithLabelHost">
<button id="shorts-bookmark-btn" aria-pressed="${bookmarkPressed}" aria-label="${bookmarkLabel}" aria-disabled="false">${ICON}</button>
<span>${bookmarkLabel}</span>
</label>
</button-view-model>
</toggle-button-view-model>
<button-view-model>
<button aria-label="Share">Share</button>
</button-view-model>
<button-view-model>
<button aria-label="Remix">Remix</button>
</button-view-model>
</reel-action-bar-view-model>
</div>
</yt-reel-player-overlay-view-model>
<ytd-comments>
<ytd-comment-engagement-bar>
<like-button-view-model>
<toggle-button-view-model>
<button aria-pressed="false" aria-label="Like this comment">Like comment</button>
</toggle-button-view-model>
</like-button-view-model>
</ytd-comment-engagement-bar>
</ytd-comments>
</ytd-reel-player-overlay-renderer-cow>
</ytd-reel-video-renderer>
</ytd-shorts>
    `;
}
