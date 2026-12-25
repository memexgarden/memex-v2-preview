import type { FC } from "react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/features/core/ui/coss/card";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { AnimatedLandingHeroIconMarqueeBackground } from "@/features/sharing/ui/hero-icon-marquee-background";

/** The page of an invite that opens, or that says why it does not. */
export const SharedInviteStatus: FC<{ errorMessage: string | null }> = ({
  errorMessage,
}) => (
  <div className="relative flex min-h-screen items-center justify-center p-6">
    <AnimatedLandingHeroIconMarqueeBackground opacity={1} />
    {errorMessage ? (
      <Card className="relative z-1 w-full max-w-120">
        <CardHeader>
          <CardTitle render={<h1 />}>Shared invite unavailable</CardTitle>
          <CardDescription>{errorMessage}</CardDescription>
        </CardHeader>
      </Card>
    ) : (
      <Spinner />
    )}
  </div>
);
