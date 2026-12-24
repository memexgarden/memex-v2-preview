import type { FC } from "react";
import {
  AnimationStyleCard,
  type ColorPickerComponent,
} from "./animation-style-card";
import { ExportButton } from "./controls";
import { HighlightAnimatorLogic } from "./logic";
import { CropFrame, PageFrame } from "./page-frames";

import { Card, CardPanel } from "@/features/core/ui/coss/card";
import { Empty } from "@/features/core/ui/coss/empty";
import { Button } from "@/features/core/ui/coss/button";
import { Input } from "@/features/core/ui/coss/input";
import { EmptyTitle } from "@/features/core/ui/coss/empty";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { useLogic } from "@/features/core/logic/use-logic";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import type { HighlightAnimatorLogicDependencies } from "./animator-types";
import { GlobeIcon, HighlighterIcon } from "@/features/icons/ui";

export const HighlightAnimatorTool: FC<{
  services: Pick<HighlightAnimatorLogicDependencies, "proxy" | "exportMedia">;
  ColorPicker: ColorPickerComponent;
}> = ({ services, ColorPicker }) => {
  const websiteInputs1: ConstructorParameters<
    typeof HighlightAnimatorLogic
  >[0]["initialInputs"] = {
    ...services,
    publicOrigin: createAppRuntimeConfig().publicOrigin,
  };
  const { logic, state } = useLogic({
    LogicClass: HighlightAnimatorLogic,
    deps: {},
    inputs: websiteInputs1,
  });
  const { surfaceRef, iframeRef } = logic;
  const urlFormError = state.urlError ?? state.frameLoadError;
  return (
    <main className="min-h-screen bg-background px-4 pb-4 text-foreground md:px-6 md:pb-6">
      {
        <>
          <header className="mx-auto mt-28 mb-4 flex max-w-360 items-center justify-start gap-4 md:mt-32">
            {
              <>
                <div className="flex items-center gap-2">
                  {
                    <>
                      <HighlighterIcon className="shrink-0" />
                      <h1 className="font-heading text-xl font-semibold">
                        {<>Highlight Animator</>}
                      </h1>
                    </>
                  }
                </div>
              </>
            }
          </header>

          <div className="mx-auto flex max-w-360 flex-col gap-4 lg:flex-row">
            {
              <>
                <div
                  className="relative flex min-h-130 min-w-0 flex-col overflow-hidden rounded-2xl border bg-card md:min-h-155 lg:flex-1"
                  ref={surfaceRef}
                >
                  {
                    <>
                      {state.loadedUrl && state.frameLoadState !== "error" ? (
                        <>
                          <PageFrame
                            size={state.pageFrameSize}
                            onSetMobileSize={logic.setMobilePageFrameSize}
                            onStartResize={logic.startPageFrameResize}
                            onResize={logic.updatePageFrameResize}
                            onStopResize={logic.stopPageFrameResize}
                          >
                            {logic.getProxyFrameSrcDoc(state) ? (
                              <iframe
                                key={logic.getProxyFrameUrl(state)}
                                srcDoc={
                                  logic.getProxyFrameSrcDoc(state) ?? undefined
                                }
                                sandbox={
                                  "allow-same-origin allow-forms allow-popups"
                                }
                                title={"Website preview"}
                                onLoad={logic.onFrameLoad}
                                className="size-full"
                                ref={iframeRef}
                              />
                            ) : (
                              <div className="grid size-full min-h-70 place-items-center p-4">
                                <p className="text-sm text-muted-foreground">
                                  {state.frameLoadState === "running"
                                    ? "Loading page through reader proxy..."
                                    : "Preparing website frame..."}
                                </p>
                              </div>
                            )}
                          </PageFrame>
                          {logic.getProxyFrameSrcDoc(state) ? (
                            <CropFrame
                              frame={state.frame}
                              isReady={state.isFrameLoaded}
                              onStartDrag={logic.startFrameDrag}
                              onMove={logic.updateFrameDrag}
                              onStopDrag={logic.stopFrameDrag}
                            />
                          ) : null}
                        </>
                      ) : (
                        <Empty>
                          {
                            <>
                              <GlobeIcon size={32} className="shrink-0" />
                              <EmptyTitle>
                                {<>Load a website to start</>}
                              </EmptyTitle>
                              <form
                                onSubmit={logic.loadUrl}
                                className="flex w-full max-w-140 gap-2"
                              >
                                {
                                  <>
                                    <Input
                                      value={state.urlInput}
                                      placeholder={"Paste website URL..."}
                                      className="min-w-0 flex-1"
                                      onChange={(event) =>
                                        logic.setUrlInput(event.target.value)
                                      }
                                      aria-label={"Website URL"}
                                      render={<input inputMode="url" />}
                                    />
                                    <Button
                                      type="submit"
                                      variant={"default"}
                                      size={"default"}
                                    >
                                      <GlobeIcon className="shrink-0" />
                                      {"Load"}
                                    </Button>
                                  </>
                                }
                              </form>
                              {urlFormError && (
                                <Alert variant="error">
                                  <AlertDescription>
                                    {urlFormError}
                                  </AlertDescription>
                                </Alert>
                              )}
                            </>
                          }
                        </Empty>
                      )}
                    </>
                  }
                </div>

                <aside className="flex min-h-0 flex-col gap-3 lg:w-90 lg:shrink-0">
                  {
                    <>
                      <Card render={<section />}>
                        <CardPanel>
                          <div className="flex flex-col gap-3">
                            <h2 className="text-sm font-semibold">
                              {<>1. Select visible frame</>}
                            </h2>
                            <p className="text-sm text-muted-foreground">
                              {
                                <>
                                  Drag the export frame, or resize the page
                                  frame for alignment.
                                </>
                              }
                            </p>
                          </div>
                        </CardPanel>
                      </Card>

                      <Card render={<section />}>
                        <CardPanel>
                          <div className="flex flex-col gap-3">
                            <h2 className="text-sm font-semibold">
                              {<>2. Select text</>}
                            </h2>
                            <p className="text-sm text-muted-foreground">
                              {
                                <>
                                  Select text directly in the page. Preview and
                                  export use the current iframe selection.
                                </>
                              }
                            </p>
                          </div>
                        </CardPanel>
                      </Card>

                      <AnimationStyleCard
                        ColorPicker={ColorPicker}
                        logic={logic}
                        state={state}
                      />

                      <Card render={<section />}>
                        <CardPanel>
                          <div className="flex flex-col gap-3">
                            <h2 className="text-sm font-semibold">
                              {<>4. Export</>}
                            </h2>
                            <div className="grid grid-cols-2 gap-2">
                              {
                                <>
                                  {logic
                                    .getExportOptions(state)
                                    .map((option) => (
                                      <ExportButton
                                        key={option.id}
                                        option={option}
                                        isLoading={
                                          state.exportState === "running" &&
                                          state.exportFormat === option.id
                                        }
                                        isDisabled={
                                          !state.loadedUrl ||
                                          state.exportState === "running" ||
                                          !option.isSupported
                                        }
                                        onExport={() =>
                                          logic.exportAnimation(option.id)
                                        }
                                      />
                                    ))}
                                </>
                              }
                            </div>
                            {state.exportError ? (
                              <Alert variant={"error"} role={"alert"}>
                                {<>{state.exportError}</>}
                              </Alert>
                            ) : null}
                          </div>
                        </CardPanel>
                      </Card>
                    </>
                  }
                </aside>
              </>
            }
          </div>
        </>
      }
    </main>
  );
};
