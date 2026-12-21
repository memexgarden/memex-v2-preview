import { encode } from "uqr";
import { cn } from "../../coss/lib/utils.js";

/**
 * A QR code of `value`, drawn as an SVG image. A phone camera reads it, such
 * as an authenticator app that reads an `otpauth://` address.
 */
export function QrCode({
  value,
  label,
  className,
}: {
  value: string;
  /** What the code holds, for a screen reader. */
  label: string;
  className?: string;
}) {
  // A border of 4 modules is the quiet zone of the QR standard.
  const { data, size } = encode(value, { border: 4 });
  const path = data
    .flatMap((row, y) =>
      row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")),
    )
    .join("");
  // Many phone cameras read only dark modules on a light ground, so the code
  // keeps black on white in the dark theme too.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  return (
    <img
      alt={label}
      src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
      className={cn("size-40 rounded-lg", className)}
    />
  );
}
