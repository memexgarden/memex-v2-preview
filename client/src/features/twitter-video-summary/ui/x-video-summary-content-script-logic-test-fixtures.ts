export const icon = `<svg viewBox="0 0 9 9"><circle/><path/></svg>`;
export const player = (label = "Play") =>
  `<div class="player"><video></video><div><button id="play" data-testid="x" aria-label="${label}">${icon}</button></div></div>`;
export const status = (id: number, name = "writer") =>
  `<a href="/${name}/status/${id}"><time>1h</time></a>`;
export const show = (html: string) => {
  const element = document.createElement("div");
  element.innerHTML = html;
  document.body.append(element);
  return element;
};
export const post = (id: number) =>
  show(`<article>${status(id)}<p> A  video post </p>${player()}</article>`);
export const buttons = (root: ParentNode = document) =>
  Array.from(
    root.querySelectorAll<HTMLButtonElement>(".memex-x-video-summary-button"),
  );
export const click = (button: Element, shiftKey = false) => {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    shiftKey,
  });
  button.dispatchEvent(event);
  return event;
};
export const setTime = (video: HTMLVideoElement, value: number) =>
  Object.defineProperty(video, "currentTime", { value, configurable: true });

export const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path fill="#123" fill-opacity="0.5" stroke="red"/></svg>`;
export const listening = new AbortController().signal;
export const settle = async () => {
  for (let turn = 0; turn < 6; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};
export const page = { id: "row-1", type: "twitter", external_id: "11" };
