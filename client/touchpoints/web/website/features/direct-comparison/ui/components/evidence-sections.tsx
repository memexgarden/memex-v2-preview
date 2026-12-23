import type { FC } from "react";
import {
  Accordion,
  AccordionTrigger,
  AccordionItem,
  AccordionPanel,
} from "@/features/core/ui/coss/accordion";
import { Card } from "@/features/core/ui/coss/card";
import type {
  DirectComparisonEvidenceGallerySection,
  DirectComparisonScreenshotCompareSection,
  DirectComparisonYouTubeEvidenceSection,
} from "../../types";
import { SECTION_STYLE } from "./page-helpers";
import { ResponsiveImage } from "./responsive-image";

export const EvidenceGallery: FC<{
  section: DirectComparisonEvidenceGallerySection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <header
      className={"flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210"}
    >
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      {section.description && <p className={"m-0"}>{section.description}</p>}
    </header>
    <div className={"grid gap-6 grid-cols-2 my-0 mx-auto max-w-260"}>
      {section.images.map((image) => (
        <figure key={image.src} className={"bg-card m-0 overflow-hidden"}>
          <ResponsiveImage image={image} />
          {image.caption && <figcaption>{image.caption}</figcaption>}
        </figure>
      ))}
    </div>
  </section>
);

export const ScreenshotCompare: FC<{
  section: DirectComparisonScreenshotCompareSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <header
      className={"flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210"}
    >
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      {section.description && <p className={"m-0"}>{section.description}</p>}
    </header>
    <div className={"grid gap-6 grid-cols-2 my-0 mx-auto max-w-260"}>
      <figure className={"bg-card m-0 overflow-hidden"}>
        <div className={"pt-4 pr-4 pb-0 pl-4"}>{section.leftLabel}</div>
        <ResponsiveImage image={section.leftImage} />
        {section.leftImage.caption && (
          <figcaption>{section.leftImage.caption}</figcaption>
        )}
      </figure>
      <figure className={"bg-card m-0 overflow-hidden"}>
        <div className={"pt-4 pr-4 pb-0 pl-4"}>{section.rightLabel}</div>
        <ResponsiveImage image={section.rightImage} />
        {section.rightImage.caption && (
          <figcaption>{section.rightImage.caption}</figcaption>
        )}
      </figure>
    </div>
  </section>
);

export const YouTubeEvidence: FC<{
  section: DirectComparisonYouTubeEvidenceSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <header
      className={"flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210"}
    >
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      {section.description && <p className={"m-0"}>{section.description}</p>}
    </header>
    <div
      className={
        "grid grid-cols-1 gap-6 md:grid-cols-12 my-0 mx-auto max-w-260"
      }
    >
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- a cross-origin YouTube embed needs allow-scripts together with allow-same-origin, which the rule does not accept */}
      <iframe
        title={section.videoTitle}
        src={`https://www.youtube.com/embed/${section.youtubeVideoId}`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        loading="lazy"
        className={"aspect-video bg-background w-full md:col-span-7"}
      />
      <Card className={"block md:col-span-5"}>
        <h3 className={"mt-0 mr-0 mb-4 ml-0"}>{section.videoTitle}</h3>
        <p>{section.videoDescription}</p>
        {section.summary && <p>{section.summary}</p>}
        {section.transcript && (
          <Accordion className={""}>
            <AccordionItem value="transcript">
              <AccordionTrigger className={"justify-start"}>
                Video transcript
              </AccordionTrigger>

              <AccordionPanel keepMounted>
                <p>{section.transcript}</p>
              </AccordionPanel>
            </AccordionItem>
          </Accordion>
        )}
      </Card>
    </div>
  </section>
);
