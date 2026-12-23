import type { FC } from "react";
import { ResolvedImage } from "@/features/image-support/ui/resolved-image";
import type { DirectComparisonImage } from "../../types";

export const ResponsiveImage: FC<{
  image: DirectComparisonImage;
}> = ({ image }) => (
  <picture>
    <ResolvedImage
      src={image.src}
      srcSet={image.srcSet}
      component={"img"}
      sizes={image.sizes}
      alt={image.alt}
      width={image.width}
      height={image.height}
      loading="lazy"
      decoding="async"
    />
  </picture>
);
