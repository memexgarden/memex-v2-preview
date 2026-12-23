import type { FC } from "react";
import { LibraryExamples } from "@/features/landing-page/ui/library-examples";
import { UniversalResultCard } from "@/features/search/ui/result-cards";

const LandingLibraryExamples: FC<{ layout: "capture" | "agents" }> = ({
  layout,
}) => <LibraryExamples layout={layout} ResultCard={UniversalResultCard} />;
export default LandingLibraryExamples;
