import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const NEUTRAL = /--color-(neutral-\d+):\s*oklch\((\S+) 0 (none|0)\);/g;

function readNeutrals(css: string) {
  return [...css.matchAll(NEUTRAL)].map(([, name, lightness, hue]) => ({
    name,
    lightness,
    hue,
  }));
}

describe("neutral grays", () => {
  // A Tailwind update that changes a gray must change the copy as well.
  it("repeat Tailwind's grays without the hue that old browsers misread", () => {
    const tailwind = readNeutrals(
      readFileSync(
        createRequire(import.meta.url).resolve("tailwindcss/theme.css"),
        "utf8",
      ),
    );
    const project = readNeutrals(
      readFileSync(new URL("./project.css", import.meta.url), "utf8"),
    );

    expect(tailwind).toHaveLength(11);
    expect(project).toEqual(tailwind.map((gray) => ({ ...gray, hue: "0" })));
  });
});
