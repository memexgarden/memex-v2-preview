import memexLogoUrl from "@/files/icons/memexlogosolid.svg";
import { Button } from "@/features/core/ui/coss/button";
import type { FC } from "react";

export const LandingPageHeaderBrand: FC = () => (
  <Button
    variant="ghost"
    size="lg"
    render={<a href="/" aria-label="Memex home" />}
    aria-label="Memex home"
    className="px-0 hover:bg-transparent max-sm:size-7"
  >
    <img
      src={memexLogoUrl}
      alt=""
      aria-hidden="true"
      className="size-6 sm:size-7"
    />
    <span className="font-heading text-3xl font-bold max-sm:hidden">memex</span>
  </Button>
);
