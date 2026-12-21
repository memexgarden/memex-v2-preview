import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { copyTextToClipboard } from '@/utils/clipboard'
import {
    buildSerializedClipboardServiceSource,
    type ClipboardServiceInterface,
} from '@/services/clipboard'

export type XPostsExportFormat = 'urls' | 'embeds'

const DEFAULT_POST_COUNT = 50
const MIN_POST_COUNT = 1
const MAX_POST_COUNT = 1000

export function getNormalizedXPostCount(value: string): number {
    const parsedValue = Number.parseInt(value, 10)

    if (!Number.isFinite(parsedValue)) {
        return DEFAULT_POST_COUNT
    }

    return Math.min(MAX_POST_COUNT, Math.max(MIN_POST_COUNT, parsedValue))
}

export function buildTopXPostsConsoleScript(input: {
    postCount: number
    format: XPostsExportFormat
}): string {
    const postCount = Math.min(
        MAX_POST_COUNT,
        Math.max(MIN_POST_COUNT, input.postCount),
    )
    const outputMode = input.format === 'embeds' ? 'embeds' : 'urls'

    return `(async () => {
  const targetCount = ${postCount};
  const outputMode = "${outputMode}";
  const maxScrolls = 80;
  const delayMs = 800;
${buildSerializedClipboardServiceSource()}

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const normalizePostUrl = (href) => {
    try {
      const url = new URL(href, location.href);
      const match = url.pathname.match(/^\\/([^/?#]+)\\/status\\/(\\d+)/);
      if (!match) return null;

      return "https://x.com/" + match[1] + "/status/" + match[2];
    } catch {
      return null;
    }
  };

  const getArticleUrl = (article) => {
    const links = article.querySelectorAll('a[href*="/status/"]');
    for (const link of links) {
      const url = normalizePostUrl(link.getAttribute("href"));
      if (url) return url;
    }

    return null;
  };

  const buildEmbedHtml = (url) =>
    '<blockquote class="twitter-tweet"><a href="' +
    url +
    '"></a><script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script></blockquote>';

  const urls = new Set();

  for (let i = 0; i < maxScrolls && urls.size < targetCount; i += 1) {
    document.querySelectorAll("article").forEach((article) => {
      if (urls.size >= targetCount) return;

      const url = getArticleUrl(article);
      if (url) urls.add(url);
    });

    if (urls.size >= targetCount) break;

    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "smooth",
    });

    await sleep(delayMs);
  }

  const result = [...urls].slice(0, targetCount);
  const output =
    outputMode === "embeds"
      ? result.map(buildEmbedHtml).join("\\n\\n")
      : result.join("\\n");

  const copied = await clipboardService.copyText(output, {
    continueAfterDevtoolsError: true,
    fallback: "selection",
  });

  console.log("Found " + result.length + " X/Twitter post URLs:");
  console.table(result);

  if (copied) {
    console.log(
      outputMode === "embeds"
        ? "Copied X embed HTML to clipboard."
        : "Copied URL list to clipboard.",
    );
  } else {
    console.warn("Could not copy automatically. The output is printed below; copy it manually.");
    console.log(output);
  }

  return output;
})();`
}

type XPostsExportToolLandingLogicProps = {
    clipboardService: ClipboardServiceInterface
}

export class XPostsExportToolLandingLogic extends Logic<
    { initialInputs: XPostsExportToolLandingLogicProps },
    {
        postCountValue: string
        status: string | null
        copyState: TaskState
        copyError: string | null
    }
> {
    constructor(deps: { initialInputs: XPostsExportToolLandingLogicProps }) {
        super({
            deps,

            initialState: {
                postCountValue: String(DEFAULT_POST_COUNT),
                status: null,
                copyError: null,
                copyState: 'pristine',
            },
        })
    }

    get postCount(): number {
        return getNormalizedXPostCount(this.state.postCountValue)
    }

    setPostCount = (value: string): void => {
        const numericValue = value.replace(/\D/g, '')
        const parsedValue = Number.parseInt(numericValue, 10)

        this.setState({
            postCountValue:
                Number.isFinite(parsedValue) && parsedValue > MAX_POST_COUNT
                    ? String(MAX_POST_COUNT)
                    : numericValue,
            status: null,
            copyError: null,
        })
    }

    copySnippet = async (format: XPostsExportFormat): Promise<void> => {
        this.setState({ status: null, copyError: null })

        await this.executeTask('copy', async () => {
            try {
                await copyTextToClipboard(
                    this.currentInputs.clipboardService,
                    buildTopXPostsConsoleScript({
                        postCount: this.postCount,
                        format,
                    }),
                )
                this.setState({
                    status:
                        format === 'embeds'
                            ? 'Copied embed HTML snippet'
                            : 'Copied URL list snippet',
                })
            } catch {
                throw new Error('Could not copy the snippet.')
            }
        })
    }
}
