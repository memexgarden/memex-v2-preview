// @vitest-environment happy-dom
import { Editor } from "@tiptap/react";
import { expect, it, onTestFinished } from "vitest";
import { jsonContentHasMemexReferenceId } from "@app/common/features/core/utils/content/reference-content-ids";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { DEFAULT_AGENT_CHAT_EDITOR_ID as editorId } from "@/features/core/ui/components/shared-composer/types";
import { MemexEditorLogic } from "@/features/editor/ui/memex-editor-logic";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import video from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import { setupDashboardLogicTest } from "./test-dashboard-logic";
import { setupCommandRouting } from "./test-dashboard-command-routing";

async function setup() {
  const {
    logic: dashboard,
    deps,
    globalLogic,
  } = await setupDashboardLogicTest();
  const { commands, routing, events } = await setupCommandRouting(
    dashboard,
    deps,
  );
  async function createEditor() {
    const ready = Promise.withResolvers<Editor>();
    let submitted: string | undefined;
    const { logic } = await setupLogicTest(
      {},
      () =>
        new MemexEditorLogic({
          ...deps,
          initialInputs: {
            editorId,
            events,
            context: "agent-chat",
            editable: true,
            commandActions: {
              addContentEntitiesToCache: (entities) =>
                globalLogic.addContentEntitiesToCache(entities),
              setActiveEditorId: (id) => globalLogic.setActiveEditorId(id),
            },
            onEditorReady: ready.resolve,
            onConfirm: (options) => {
              if (options?.instantExecute) submitted = logic.editor?.getText();
            },
            onCancel: () => {},
          },
        }),
    );
    return { logic, ready, submitted: () => submitted };
  }
  async function mount() {
    const { logic, ready, submitted } = await createEditor();
    const wrapper = document.createElement("div");
    document.body.append(wrapper);
    logic.setEditorWrapper(wrapper);
    const editor = new Editor({
      ...logic.getEditorOptions(),
      element: wrapper,
    });
    onTestFinished(() => {
      editor.destroy();
      wrapper.remove();
    });
    await ready.promise;
    return { editor, ref: logic.getEditorRef(), submitted };
  }
  return {
    dashboard,
    globalLogic,
    commands,
    routing,
    events,
    mount,
    createEditor,
    logger: deps.services.logger,
  };
}

it.each(["restart", "replacement"])(
  "submits only the original document after editor %s",
  async (change) => {
    const { dashboard, commands, globalLogic, mount } = await setup();
    const replacement = await mount();
    const original = await mount();
    const text = video.videoInfo.title;
    const command = commands.executeDashboardEditorCommand({
      target: "agent-chat",
      operations: [
        {
          type: "setDocumentContent",
          content: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          },
        },
        { type: "confirmEdit", options: { instantExecute: true } },
      ],
    });
    expect(original.editor.getText()).toBe(text);
    if (change === "restart") {
      await commands.cleanup();
      await commands.initialize();
    } else {
      globalLogic.registerEditor(editorId, replacement.ref);
    }
    await command;
    expect(original.submitted()).toBe(text);
    expect(replacement.editor.isEmpty).toBe(true);
    expect(replacement.submitted()).toBeUndefined();
    expect(dashboard.state.activeRoute).toBe("search");
  },
);

it.each(["live", "unmounted", "new-draft"])(
  "keeps the %s command without reopening chat after a router restart",
  async (mode) => {
    const { dashboard, routing, events, mount } = await setup();
    const current = mode === "unmounted" ? undefined : await mount();
    const text = video.url;
    const pending = events.emit({
      type: "editorCommandRequested",
      request: {
        target: "agent-chat",
        routing: mode === "new-draft" ? "new-draft" : "explicit",
        operations: [{ type: "appendHtml", html: `<p>${text}</p>` }],
      },
    });
    const closing = routing.cleanup();
    await routing.initialize();
    await Promise.all([closing, pending]);
    const destination = mode === "live" ? current : await mount();
    expect(destination?.editor.getText()).toBe(text);
    expect(dashboard.state.activeRoute).toBe("search");
  },
);

it("ignores old navigation and handles new requests after a restart", async () => {
  const { dashboard, routing, events } = await setup();
  const pending = events.emit({
    type: "dashboardRouteRequested",
    route: "settings",
  });
  const closing = routing.cleanup();
  await routing.initialize();
  await Promise.all([closing, pending]);
  expect(dashboard.state.activeRoute).toBe("search");
  await events.emit({ type: "dashboardRouteRequested", route: "settings" });
  expect(dashboard.state.activeRoute).toBe("settings");
});

it("reports a command that times out after the router closes", async () => {
  const { createEditor, globalLogic, events, routing, logger } = await setup();
  const { logic } = await createEditor();
  globalLogic.registerEditor(editorId, logic.getEditorRef());
  const pending = events.emit({
    type: "editorCommandRequested",
    request: {
      target: "agent-chat",
      requireReady: true,
      timeoutMs: 1,
      operations: [{ type: "clearContent" }],
    },
  });
  await routing.cleanup();
  await pending;
  expect(logger.entries).toContainEqual(
    expect.objectContaining({
      level: "error",
      message: "Error routing dashboard event",
    }),
  );
});

it.each(["event", "direct command"])(
  "keeps a pending mention from a closed route in the editor via %s",
  async (source) => {
    const { dashboard, routing, events, commands, mount } = await setup();
    const { ref } = await mount();
    const page = buildPageEntity(crypto.randomUUID(), {
      url: video.url,
      title: video.videoInfo.title,
    });
    const request = {
      target: "agent-chat",
      contentEntityId: page.id,
      contentEntity: page,
    } as const;
    if (source === "event") {
      const pending = events.emit({
        type: "dashboardMentionRequested",
        ...request,
      });
      const closing = routing.cleanup();
      await routing.initialize();
      await Promise.all([closing, pending]);
    } else {
      await commands.addMentionToDashboardEditor(request, {
        navigationSignal: AbortSignal.abort(),
      });
    }
    expect(
      jsonContentHasMemexReferenceId(ref.getEditorJSONState(), page.id),
    ).toBe(true);
    expect(dashboard.state.activeRoute).toBe("search");
  },
);
