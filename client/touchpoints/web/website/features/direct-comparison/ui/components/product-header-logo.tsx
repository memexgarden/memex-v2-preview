import type { FC } from "react";
import Icon from "@/features/core/ui/components/icon";
import type { DirectComparisonProduct } from "../../types";

export const ProductHeaderLogo: FC<{
  product: DirectComparisonProduct;
}> = ({ product }) => (
  <span
    aria-label={product.name}
    className={
      "items-center inline-flex gap-3 justify-center min-h-full w-full"
    }
  >
    {product.logoIcon && (
      <Icon
        icon={product.logoIcon}
        originalImage={product.useOriginalLogoIcon}
      />
    )}
    <span>{product.name}</span>
  </span>
);
