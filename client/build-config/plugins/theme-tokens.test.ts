import { expect, it } from "vitest";
import { pickThemeTokens } from "./theme-tokens";

// As Tailwind and Vite write the tokens of `coss.css`.
const COMPILED =
  "@layer theme{:root,:host{--color-black:#000;--color-white:#fff;--color-neutral-950:oklch(14.5% 0 0)}}" +
  ":root{--background:var(--color-white);--input:#0000001a;--popover:var(--color-white)}" +
  "@supports (color:color-mix(in lab, red, red)){:root{--input:color-mix(in oklab, var(--color-black) 10%, transparent)}}" +
  ".dark{--background:#161616;--input:#ffffff14;--popover:var(--background)}" +
  "@supports (color:color-mix(in lab, red, red)){.dark{--popover:color-mix(in srgb, var(--background) 98%, var(--color-white))}}" +
  ".text-sm{font-size:.875rem}";

it("picks the tokens with the tokens that they use, as a shadow root applies them", () => {
  expect(pickThemeTokens(COMPILED, ["popover", "input"])).toBe(
    ":host{--color-black:#000;--color-white:#fff;--background:var(--color-white);" +
      "--input:color-mix(in oklab, var(--color-black) 10%, transparent);--popover:var(--color-white)}" +
      ":host(.dark){--background:#161616;--input:#ffffff14;--popover:var(--background)}",
  );
});

it("stops the build when the theme lost a token", () => {
  expect(() => pickThemeTokens(COMPILED, ["ring"])).toThrow(
    "The theme has no --ring",
  );
});
