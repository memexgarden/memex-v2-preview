import type { FC } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { Card } from "@/features/core/ui/coss/card";
import { useLogic } from "@/features/core/logic/use-logic";
import { ChevronLeftIcon, ChevronRightIcon } from "@/features/icons/ui";
import type {
  DirectComparisonImage,
  DirectComparisonMediaFeatureComparisonSection,
  DirectComparisonProduct,
} from "../../types";
import { DirectComparisonMediaImagePreviewLogic } from "../direct-comparison-media-image-preview-logic";
import { SECTION_STYLE } from "./page-helpers";
import { ProductHeaderLogo } from "./product-header-logo";
import { ResponsiveImage } from "./responsive-image";

export const MediaFeatureComparison: FC<{
  section: DirectComparisonMediaFeatureComparisonSection;
  memexProduct: DirectComparisonProduct;
  competitorProduct: DirectComparisonProduct;
}> = ({ section, memexProduct, competitorProduct }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <header
      className={"flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210"}
    >
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      {section.description && <p className={"m-0"}>{section.description}</p>}
    </header>
    {section.items.map((item) => (
      <article
        key={item.title}
        className={
          "flex flex-col gap-4 mt-6 mr-auto mb-0 ml-auto w-full max-w-330"
        }
      >
        <h3 className={"mt-16 mr-0 mb-0 ml-0"}>{item.title}</h3>
        <div className={"grid gap-6 grid-cols-1"}>
          {[
            {
              product: memexProduct,
              entry: item.memex,
            },
            {
              product: competitorProduct,
              entry: item.competitor,
            },
          ].map((tool) => (
            <Card
              key={`${item.title}-${tool.product.name}`}
              className={"block"}
            >
              <h4 className={"items-center flex mt-0 mr-0 mb-4 ml-0"}>
                <ProductHeaderLogo product={tool.product} />
              </h4>
              <p className={"mt-0 mr-0 mb-4 ml-0"}>{tool.entry.text}</p>
              <MediaImagePreview images={tool.entry.images} />
            </Card>
          ))}
        </div>
      </article>
    ))}
  </section>
);

const MediaImagePreview: FC<{
  images: DirectComparisonImage[];
}> = ({ images }) => {
  const { logic, state } = useLogic({
    LogicClass: DirectComparisonMediaImagePreviewLogic,
    deps: {},
  });
  const hasMultipleImages = images.length > 1;
  const activeImage = images[state.activeIndex];
  if (!activeImage) {
    return null;
  }
  const showPreviousImage = () => {
    logic.showPrevious(images.length);
  };
  const showNextImage = () => {
    logic.showNext(images.length);
  };
  return (
    <figure className={"bg-card m-0 overflow-hidden min-w-0"}>
      {hasMultipleImages && (
        <div className={"flex items-center justify-between p-3"}>
          <div className={"flex"}>
            <Button
              aria-label="Show previous image"
              onClick={showPreviousImage}
              className={""}
              variant="ghost"
              size="icon-sm"
            >
              <ChevronLeftIcon className="shrink-0" />
            </Button>
          </div>
          <div
            aria-label="Image selection"
            className={"items-center flex gap-2 justify-center"}
          >
            {images.map((image, index) => (
              <Button
                key={`${image.src}-${index}`}
                type="button"
                aria-label={`Show image ${index + 1}`}
                aria-current={index === state.activeIndex ? "true" : undefined}
                onClick={() => logic.setActiveIndex(index)}
                className={""}
              />
            ))}
          </div>
          <div className={"flex"}>
            <Button
              aria-label="Show next image"
              onClick={showNextImage}
              className={""}
              variant="ghost"
              size="icon-sm"
            >
              <ChevronRightIcon className="shrink-0" />
            </Button>
          </div>
        </div>
      )}
      <div className={"relative"}>
        <ResponsiveImage image={activeImage} />
      </div>
      {activeImage.caption && (
        <figcaption className={"text-sm p-3"}>{activeImage.caption}</figcaption>
      )}
    </figure>
  );
};
