// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.youtube.com/watch?v=page-video"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ApiWindow = {
  YT?: unknown;
  onYouTubeIframeAPIReady?: () => void;
};

/** A fresh module, because the YouTube iframe API loads once for each window. */
async function createVideoService() {
  vi.resetModules();
  const { VideoService } = await import("./video-service");
  return new VideoService();
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.head.replaceChildren();
  document.body.replaceChildren();
  window.sessionStorage.clear();
  delete (window as ApiWindow).YT;
  delete (window as ApiWindow).onYouTubeIframeAPIReady;
});

describe("a native video", () => {
  async function findPlayer() {
    document.title = "Page title";
    document.body.innerHTML = `
      <video poster="https://example.com/poster.jpg"></video>
      <h1 class="ytd-video-primary-info-renderer"></h1>
      <div id="owner-name"><a></a></div>`;
    const video = document.querySelector("video")!;
    const service = await createVideoService();
    return { service, video, player: (await service.findFirstVideoPlayer())! };
  }

  it("keeps one player for one element, also when it is found by poster", async () => {
    const { service, player } = await findPlayer();
    expect(await service.findVideoPlayers()).toEqual([player]);
    expect(
      await service.findNativeVideoPlayerByPosterUrl(
        " https://example.com/poster.jpg ",
      ),
    ).toBe(player);
    expect(await service.findNativeVideoPlayerByPosterUrl("other")).toBeNull();
  });

  it("controls the element and keeps the YouTube session rate in step", async () => {
    const { player, video } = await findPlayer();
    player.setCurrentTime(12);
    player.setPlaybackRate!(3);

    expect(video.currentTime).toBe(12);
    expect(player.getCurrentTime()).toBe(12);
    expect(video.defaultPlaybackRate).toBe(3);
    expect(player.getPlaybackRate!()).toBe(3);
    expect(
      JSON.parse(window.sessionStorage.getItem("yt-player-playback-rate")!),
    ).toMatchObject({ data: "2" });
    expect(player.getVideoUrl()).toBe(
      "https://www.youtube.com/watch?v=page-video",
    );
    expect(player.isConnected!()).toBe(true);
    video.remove();
    expect(player.isConnected!()).toBe(false);
  });

  it("stops each listener on removeListeners", async () => {
    const { player, video } = await findPlayer();
    const heard: string[] = [];
    player.onLoadedMetadata(() => heard.push("loadedmetadata"));
    player.onDurationChange(() => heard.push("durationchange"));
    player.onTimeUpdate(() => heard.push("timeupdate"));
    player.onRateChange!(() => heard.push("ratechange"));
    const fire = () => {
      for (const type of [
        "loadedmetadata",
        "durationchange",
        "timeupdate",
        "ratechange",
      ]) {
        video.dispatchEvent(new Event(type));
      }
    };

    fire();
    expect(heard).toEqual([
      "loadedmetadata",
      "durationchange",
      "timeupdate",
      "ratechange",
    ]);
    player.removeListeners();
    fire();
    expect(heard).toHaveLength(4);
  });
});

describe("a YouTube embed", () => {
  async function findPlayer() {
    document.body.innerHTML =
      '<iframe src="https://www.youtube.com/embed/embed-video?enablejsapi=1&origin=https://www.youtube.com"></iframe>';
    const iframe = document.querySelector("iframe")!;
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(((
      message: string,
    ) => {
      posted.push(JSON.parse(message));
    }) as typeof window.postMessage);
    const service = await createVideoService();
    const player = (await service.findFirstVideoPlayer())!;
    await vi.advanceTimersByTimeAsync(0);
    const receive = (data: unknown, source = iframe.contentWindow) =>
      window.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(data), source }),
      );
    return { iframe, player, posted, receive, service };
  }

  it("asks for the player API in the embed URL and waits for the reload", async () => {
    document.body.innerHTML =
      '<iframe src="https://www.youtube-nocookie.com/embed/embed-video"></iframe>';
    const iframe = document.querySelector("iframe")!;
    const player = await (await createVideoService()).findFirstVideoPlayer();

    const url = new URL(iframe.src);
    expect(url.searchParams.get("enablejsapi")).toBe("1");
    expect(url.searchParams.get("origin")).toBe("https://www.youtube.com");
    expect(player!.getVideoUrl()).toBe(
      "https://www.youtube.com/watch?v=embed-video",
    );
    await vi.advanceTimersByTimeAsync(1_999);
    expect(document.head.querySelector("script")).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(document.head.querySelector("script")?.src).toBe(
      "https://www.youtube.com/iframe_api",
    );
  });

  it("reads the state from the messages of its own frame only", async () => {
    const { player, posted, receive } = await findPlayer();
    const heard: string[] = [];
    player.onLoadedMetadata(() => heard.push("metadata"));
    player.onDurationChange(() => heard.push("duration"));
    player.onRateChange!(() => heard.push("rate"));
    expect(posted).toEqual([{ event: "listening" }]);
    const info = {
      currentTime: 4,
      duration: 90,
      playbackRate: 1.5,
      videoData: { title: "Talk", author: "Channel" },
    };

    receive({ event: "infoDelivery", info }, window);
    expect(player.getDuration()).toBe(0);
    receive({ event: "infoDelivery", info });

    expect(player.getDuration()).toBe(90);
    expect(player.getCurrentTime()).toBe(4);
    expect(player.getPlaybackRate!()).toBe(1.5);
    expect(player.getMetadata()).toEqual({ title: "Talk", channel: "Channel" });
    expect(heard).toEqual(["duration", "metadata", "rate"]);
  });

  it("sends the early commands again when the player is ready", async () => {
    const { player, posted, receive } = await findPlayer();
    posted.length = 0;
    player.setCurrentTime(30, { preservePlayback: true });
    const seek = { event: "command", func: "seekTo", args: [30, true] };
    expect(posted).toEqual([seek]);

    receive({ event: "onReady" });
    expect(posted).toEqual([seek, seek]);
    receive({ event: "onReady" });
    expect(posted).toHaveLength(2);
  });

  it("stops the messages on removeListeners and starts them when it is found again", async () => {
    const { player, posted, receive, service } = await findPlayer();
    const ticks = vi.fn();
    player.onTimeUpdate(ticks);
    vi.advanceTimersByTime(1_000);
    expect(ticks).toHaveBeenCalledOnce();

    player.removeListeners();
    expect(vi.getTimerCount()).toBe(0);
    receive({ event: "infoDelivery", info: { duration: 90 } });
    expect(ticks).toHaveBeenCalledOnce();
    expect(player.getDuration()).toBe(0);

    expect(await service.findFirstVideoPlayer()).toBe(player);
    receive({ event: "infoDelivery", info: { duration: 90 } });
    expect(player.getDuration()).toBe(90);
    expect(posted).toEqual([{ event: "listening" }, { event: "listening" }]);
  });

  it("uses the iframe API player after its script loads", async () => {
    const { iframe, player, posted } = await findPlayer();
    const seekTo = vi.fn();
    const playVideo = vi.fn();
    let events: { onReady(): void } | undefined;
    const element = vi.fn();
    (window as ApiWindow).YT = {
      Player: class {
        seekTo = seekTo;
        playVideo = playVideo;
        getDuration = () => 60;
        constructor(target: HTMLElement, options: { events: typeof events }) {
          element(target);
          events = options.events;
        }
      },
    };
    (window as ApiWindow).onYouTubeIframeAPIReady!();
    await vi.advanceTimersByTimeAsync(0);
    expect(element).toHaveBeenCalledExactlyOnceWith(iframe);

    events!.onReady();
    posted.length = 0;
    player.setCurrentTime(20);
    expect(player.getDuration()).toBe(60);
    expect(seekTo).toHaveBeenCalledExactlyOnceWith(20, true);
    expect(playVideo).toHaveBeenCalledOnce();
    expect(posted).toEqual([]);
  });
});
