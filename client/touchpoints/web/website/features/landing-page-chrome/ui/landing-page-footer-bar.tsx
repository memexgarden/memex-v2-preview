import memexLogoUrl from "@/files/icons/memexlogosolid.svg";
import { Button } from "@/features/core/ui/coss/button";
import type { FC } from "react";
import Icon from "@/features/core/ui/components/icon";

export const LandingPageFooterBar: FC = () => (
  <div className="flex flex-wrap items-center justify-between gap-6">
    <div aria-label="Memex" className="flex items-center gap-3">
      <img
        src={memexLogoUrl}
        alt=""
        aria-hidden="true"
        className="size-8 sm:size-14"
      />
      <span className="font-heading text-3xl font-bold sm:text-6xl">memex</span>
    </div>
    <nav aria-label="Footer navigation" className="flex items-center gap-2">
      <Button
        size="icon"
        variant="ghost"
        render={
          <a
            href="https://x.com/memexgarden"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Memex on X"
          />
        }
        aria-label="Memex on X"
      >
        <Icon icon="xLogo" size="18px" />
      </Button>
      <Button
        variant="ghost"
        render={<a href="/privacy" aria-label="Privacy" />}
      >
        Privacy
      </Button>
      <Button variant="ghost" render={<a href="/terms" aria-label="Terms" />}>
        Terms
      </Button>
    </nav>
  </div>
);
