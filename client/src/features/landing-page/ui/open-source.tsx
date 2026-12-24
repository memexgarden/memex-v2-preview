import { GITHUB_URL } from "@/features/core/utils/website/links";
import { ClockIcon } from "@/features/icons/ui";
import { Button } from "@/features/core/ui/coss/button";
import { Tile } from "@/features/core/ui/project-registry/tile/tile";
import githubMark from "@/files/icons/github-mark.svg";

export function OpenSource() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-6 text-center">
      <Tile size="compact" className="w-full">
        <blockquote className="rounded-2xl bg-background p-6 text-balance font-heading text-2xl leading-snug shadow-sm sm:text-3xl">
          “I read on my commute. Show the{" "}
          <span className="inline-flex items-center gap-1.5 rounded-full bg-success/15 px-3 text-success-foreground">
            <ClockIcon aria-hidden className="size-5" />
            reading time
          </span>{" "}
          on every saved article so I can pick one that fits my ride.”
        </blockquote>
      </Tile>
      <Button
        size="xl"
        render={
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View on GitHub"
          />
        }
      >
        <img src={githubMark} alt="" className="size-5 invert dark:invert-0" />
        View on GitHub
      </Button>
    </div>
  );
}
