import type { ComponentType, FC } from "react";
import { Alert } from "@/features/core/ui/coss/alert";
import { Card, CardPanel } from "@/features/core/ui/coss/card";
import { Input } from "@/features/core/ui/coss/input";
import { Slider } from "@/features/core/ui/coss/slider";
import type { HighlightAnimatorLogicState } from "./animator-types";
import {
  COLOR_OPTIONS,
  LayerModeButton,
  StyleButton,
  TEXT_COLOR_OPTIONS,
} from "./controls";
import type { HighlightAnimatorLogic } from "./logic";

const CUSTOM_COLOR_ID = 99;
const CUSTOM_TEXT_COLOR_ID = 199;

/** The highlight color picker of the reader, which the route supplies. */
export type ColorPickerComponent = ComponentType<{
  colors: { id: string; label: string; value: string }[];
  selectedColorId: number;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelectColor: (colorId: number) => void;
  overlayId: string;
  placement: "bottom-start";
  ariaLabel: string;
  swatchSizePx: number;
}>;

export const AnimationStyleCard: FC<{
  ColorPicker: ColorPickerComponent;
  logic: HighlightAnimatorLogic;
  state: Readonly<HighlightAnimatorLogicState>;
}> = ({ ColorPicker, logic, state }) => {
  const presetColor = COLOR_OPTIONS.find(
    (option) => option.value.toLowerCase() === state.color.toLowerCase(),
  );
  const colorPickerOptions = presetColor
    ? COLOR_OPTIONS
    : [
        ...COLOR_OPTIONS,
        {
          id: CUSTOM_COLOR_ID.toString(),
          label: "Custom",
          value: state.color,
        },
      ];
  const selectedColorId = presetColor
    ? Number(presetColor.id)
    : CUSTOM_COLOR_ID;
  const presetTextColor = TEXT_COLOR_OPTIONS.find(
    (option) => option.value.toLowerCase() === state.textColor.toLowerCase(),
  );
  const textColorPickerOptions = presetTextColor
    ? TEXT_COLOR_OPTIONS
    : [
        ...TEXT_COLOR_OPTIONS,
        {
          id: CUSTOM_TEXT_COLOR_ID.toString(),
          label: "Custom",
          value: state.textColor,
        },
      ];
  const selectedTextColorId = presetTextColor
    ? Number(presetTextColor.id)
    : CUSTOM_TEXT_COLOR_ID;
  return (
    <Card render={<section />}>
      <CardPanel>
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">
            {<>3. Select animation style</>}
          </h2>
          <div className="flex flex-col gap-2">
            {
              <>
                <span className="text-xs font-semibold text-muted-foreground">
                  {<>Marker color</>}
                </span>
                <div className="flex items-center gap-2">
                  {
                    <>
                      <ColorPicker
                        colors={colorPickerOptions}
                        selectedColorId={selectedColorId}
                        isOpen={state.isColorPickerOpen}
                        onToggle={() =>
                          logic.setIsColorPickerOpen(!state.isColorPickerOpen)
                        }
                        onClose={() => logic.setIsColorPickerOpen(false)}
                        onSelectColor={(colorId) =>
                          logic.selectColorOption(colorId, colorPickerOptions)
                        }
                        overlayId="highlight-animator-color-picker"
                        placement="bottom-start"
                        ariaLabel="Open highlight colors"
                        swatchSizePx={16}
                      />
                      <Input
                        type={"color"}
                        value={state.color}
                        className="w-12 shrink-0"
                        onChange={(event) => logic.setColor(event.target.value)}
                        aria-label={"Pick custom highlight color"}
                      />
                      <Input
                        value={state.colorHexInput}
                        placeholder={"#f7d84a"}
                        className="flex-1 min-w-0"
                        onChange={(event) =>
                          logic.setColorHexInput(event.target.value)
                        }
                        aria-label={"Custom highlight hex color"}
                        aria-invalid={
                          (logic.getColorHexError(state.colorHexInput)
                            ? "error"
                            : undefined) === "error"
                        }
                        size={"sm"}
                      />
                    </>
                  }
                </div>
                {logic.getColorHexError(state.colorHexInput) ? (
                  <Alert variant={"error"} role={"alert"}>
                    {<>{logic.getColorHexError(state.colorHexInput)}</>}
                  </Alert>
                ) : null}
                {state.style === "cursor-select" ? (
                  <>
                    <span className="text-xs font-semibold text-muted-foreground">
                      {<>Text color</>}
                    </span>
                    <div className="flex items-center gap-2">
                      {
                        <>
                          <ColorPicker
                            colors={textColorPickerOptions}
                            selectedColorId={selectedTextColorId}
                            isOpen={state.isTextColorPickerOpen}
                            onToggle={() =>
                              logic.setIsTextColorPickerOpen(
                                !logic.isTextColorPickerOpen,
                              )
                            }
                            onClose={() =>
                              logic.setIsTextColorPickerOpen(false)
                            }
                            onSelectColor={(colorId) =>
                              logic.selectTextColorOption(
                                colorId,
                                textColorPickerOptions,
                              )
                            }
                            overlayId="highlight-animator-text-color-picker"
                            placement="bottom-start"
                            ariaLabel="Open marked text colors"
                            swatchSizePx={16}
                          />
                          <Input
                            type={"color"}
                            value={state.textColor}
                            className="w-12 shrink-0"
                            onChange={(event) =>
                              logic.setTextColor(event.target.value)
                            }
                            aria-label={"Pick marked text color"}
                          />
                          <Input
                            value={state.textColorHexInput}
                            placeholder={"#111827"}
                            className="flex-1 min-w-0"
                            onChange={(event) =>
                              logic.setTextColorHexInput(event.target.value)
                            }
                            aria-label={"Custom marked text hex color"}
                            aria-invalid={
                              (logic.getTextColorHexError(
                                state.textColorHexInput,
                              )
                                ? "error"
                                : undefined) === "error"
                            }
                            size={"sm"}
                          />
                        </>
                      }
                    </div>
                    {logic.getTextColorHexError(state.textColorHexInput) ? (
                      <Alert variant={"error"} role={"alert"}>
                        {
                          <>
                            {logic.getTextColorHexError(
                              state.textColorHexInput,
                            )}
                          </>
                        }
                      </Alert>
                    ) : null}
                  </>
                ) : null}
              </>
            }
          </div>
          <div className="grid grid-cols-2 gap-2">
            {
              <>
                {logic.animationStyles.map((option) => (
                  <StyleButton
                    key={option.id}
                    option={option}
                    selectedStyle={state.style}
                    onSelect={logic.setStyle}
                  />
                ))}
              </>
            }
          </div>
          <div className="flex flex-col gap-2">
            {
              <>
                <span className="text-xs font-semibold text-muted-foreground">
                  {<>Markup layer</>}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {
                    <>
                      {logic.markupLayerModes.map((option) => (
                        <LayerModeButton
                          key={option.id}
                          option={option}
                          selectedMode={state.markupLayerMode}
                          onSelect={logic.setMarkupLayerMode}
                        />
                      ))}
                    </>
                  }
                </div>
              </>
            }
          </div>
          <div className="flex flex-col gap-2">
            {
              <>
                <div className="flex items-center justify-between gap-2">
                  {
                    <>
                      <span className="text-xs font-semibold text-muted-foreground">
                        {<>Speed</>}
                      </span>
                      <span className="text-xs font-semibold text-foreground">
                        {<>{logic.getSpeedLabel(state.speedDurationMs)}</>}
                      </span>
                    </>
                  }
                </div>
                <Slider
                  getAriaLabel={() => "Animation speed"}
                  min={0}
                  max={100}
                  step={1}
                  value={logic.getSpeedSliderValue(state.speedDurationMs)}
                  onValueChange={(value) =>
                    logic.setSpeedFromSliderValue(Number(value))
                  }
                  className="w-full"
                />
                <div className="flex justify-between text-xs text-muted-foreground">
                  {
                    <>
                      <span>Slower</span>
                      <span>Faster</span>
                    </>
                  }
                </div>
              </>
            }
          </div>
        </div>
      </CardPanel>
    </Card>
  );
};
