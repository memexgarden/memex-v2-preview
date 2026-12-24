// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { Effect } from "effect";
import { afterEach, expect, onTestFinished, test } from "vitest";
import type { SharedSearchLinkListItem } from "@app/common/features/sharing/types";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay/context";
import { renderInApp } from "../../core/logic/use-logic-test-app";
import { SearchShareModal } from "./search-share-modal";

afterEach(cleanup);

const createLink = (id: string, title?: string): SharedSearchLinkListItem =>
  ({
    sharedResourceId: id,
    title,
    description: undefined,
    definition: { query: "hypertext" },
    createdAt: "2026-01-02T03:04:05.000Z",
  }) as SharedSearchLinkListItem;

async function renderModal(options: {
  deletingId?: string;
  onUpdate?: () => Promise<void>;
}) {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const links = [createLink("first", "Memex research"), createLink("second")];
  renderInApp(
    <OverlayEnvironmentProvider anchor={document.body}>
      <SearchShareModal
        isOpen
        onClose={() => {}}
        onCreateLink={record("create")}
        onCopyLink={record("copy")}
        title=""
        description=""
        onTitleChange={record("title")}
        onDescriptionChange={record("description")}
        definition={links[0]!.definition}
        canCreateLink
        hasEquivalentPublicLink={false}
        creationState="idle"
        existingLinks={links}
        existingLinksLoadState="success"
        deletingSharedResourceId={options.deletingId}
        buildExistingLinkUrl={(link) =>
          `https://x.test/${link.sharedResourceId}`
        }
        onCopyExistingLink={(link) =>
          calls.push(["copy", link.sharedResourceId])
        }
        onDeleteExistingLink={(link) =>
          calls.push(["delete", link.sharedResourceId])
        }
        onUpdateExistingLink={({ link, title, description }) => {
          calls.push(["update", link.sharedResourceId, { title, description }]);
          return Effect.tryPromise({
            try: async () => options.onUpdate?.(),
            catch: (error) => error,
          });
        }}
      />
    </OverlayEnvironmentProvider>,
  );
  // The scroll area measures itself after the first render.
  await act(async () => {});
  return calls;
}

const saveFailure = (fields: string) =>
  `Could not save the ${fields}. Try again. If it fails again, reload the page.`;
const isSpinning = (name: string) =>
  button(name).querySelector('[role="status"]') !== null;

const button = (name: string, index = 0) =>
  screen.getAllByRole("button", { name })[index] as HTMLButtonElement;

test("lists each link with its URL and its actions", async () => {
  const calls = await renderModal({ deletingId: "second" });
  expect(screen.getByText("Memex research")).toBeTruthy();
  expect(screen.getByText("Untitled link").dataset.placeholder).toBe("true");
  expect(screen.getAllByText("No description")).toHaveLength(2);
  expect(
    screen
      .getAllByLabelText<HTMLInputElement>("Shared search URL")
      .map((input) => input.value),
  ).toEqual(["https://x.test/first", "https://x.test/second"]);
  fireEvent.click(button("Copy", 1));
  fireEvent.click(button("Revoke"));
  expect(calls).toEqual([
    ["copy", "second"],
    ["delete", "first"],
  ]);
});

test.each([
  ["title", "Memex research", "Renamed", { title: "Renamed" }],
  [
    "description",
    "",
    "Notes",
    { title: "Memex research", description: "Notes" },
  ],
])("edits the %s of one link", async (field, before, after, changes) => {
  let finish = () => {};
  const calls = await renderModal({
    onUpdate: () => new Promise((resolve) => (finish = resolve)),
  });
  const label = `Shared link ${field}`;
  fireEvent.click(button(`Edit ${field}`));
  const input = screen.getByLabelText<HTMLInputElement>(label);
  expect(input.value).toBe(before);
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: after } });
  fireEvent.click(button(`Save ${field}`));
  await waitFor(() => expect(button(`Save ${field}`).disabled).toBe(true));
  expect(button(`Cancel ${field} edit`).disabled).toBe(true);
  expect(calls).toEqual([["update", "first", { ...changes }]]);
  finish();
  await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
});

test("shows a failed save at its link until the next save", async () => {
  let isOffline = true;
  await renderModal({
    onUpdate: async () => {
      if (isOffline) throw new Error("Failed to fetch");
    },
  });
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Save title"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    saveFailure("title"),
  );
  expect(screen.getByLabelText("Shared link title")).toBeTruthy();
  isOffline = false;
  fireEvent.click(button("Save title"));

  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.queryByLabelText("Shared link title")).toBeNull();
});

test.each(["title", "description"])(
  "cancels a %s edit and saves with Enter",
  async (field) => {
    const calls = await renderModal({});
    const label = `Shared link ${field}`;
    fireEvent.click(button(`Edit ${field}`, 1));
    fireEvent.keyDown(screen.getByLabelText(label), { key: "Escape" });
    expect(screen.queryByLabelText(label)).toBeNull();
    fireEvent.click(button(`Edit ${field}`, 1));
    fireEvent.click(button(`Cancel ${field} edit`));
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(calls).toEqual([]);

    fireEvent.click(button(`Edit ${field}`, 1));
    fireEvent.keyDown(screen.getByLabelText(label), { key: "Enter" });
    await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
    expect(calls).toMatchObject([["update", "second", { [field]: "" }]]);
  },
);

test("shows progress only at the field that is saved", async () => {
  let finish = () => {};
  await renderModal({
    onUpdate: () => new Promise((resolve) => (finish = resolve)),
  });
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Edit description"));
  fireEvent.click(button("Save title"));

  await waitFor(() => expect(isSpinning("Save title")).toBe(true));
  expect(isSpinning("Save description")).toBe(false);
  expect(button("Save description").disabled).toBe(true);

  finish();
  await waitFor(() => expect(button("Save description").disabled).toBe(false));
});

test("removes a failure when the user discards its text", async () => {
  await renderModal({
    onUpdate: async () => {
      throw new Error("Failed to fetch");
    },
  });
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Edit description"));
  fireEvent.click(button("Save title"));
  await screen.findByRole("alert");

  fireEvent.click(button("Cancel description edit"));
  expect(screen.queryByRole("alert")).toBeTruthy();
  fireEvent.click(button("Cancel title edit"));

  expect(screen.queryByRole("alert")).toBeNull();
});

test("shows a failure at its link while the user edits another link", async () => {
  let fail = (_error: Error) => {};
  await renderModal({
    onUpdate: () => new Promise((_, reject) => (fail = reject)),
  });
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Save title"));
  await waitFor(() => expect(button("Save title").disabled).toBe(true));
  fireEvent.click(button("Edit title"));
  fail(new Error("Failed to fetch"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    saveFailure("title"),
  );
  fireEvent.click(button("Cancel title edit"));
  expect(screen.queryByRole("alert")).toBeTruthy();
});

test("names each field that failed until that field is saved", async () => {
  let isOffline = true;
  await renderModal({
    onUpdate: async () => {
      if (isOffline) throw new Error("Failed to fetch");
    },
  });
  const field = (name: string) => screen.getByLabelText(`Shared link ${name}`);
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Edit description"));
  fireEvent.click(button("Save description"));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe(saveFailure("description"));
  expect(field("description").getAttribute("aria-invalid")).toBe("true");
  expect(field("description").getAttribute("aria-describedby")).toBe(alert.id);
  expect(field("title").hasAttribute("aria-invalid")).toBe(false);
  expect(field("title").getAttribute("aria-describedby")).toBeNull();

  fireEvent.click(button("Save title"));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      saveFailure("title and the description"),
    ),
  );

  isOffline = false;
  fireEvent.click(button("Save description"));
  await waitFor(() =>
    expect(screen.queryByLabelText("Shared link description")).toBeNull(),
  );
  expect(screen.getByRole("alert").textContent).toBe(saveFailure("title"));

  fireEvent.click(button("Save title"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("names both fields when a save that waited did not run", async () => {
  let fail = (_error: Error) => {};
  const calls = await renderModal({
    onUpdate: () => new Promise((_, reject) => (fail = reject)),
  });
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Edit description"));
  fireEvent.click(button("Save title"));
  await waitFor(() => expect(calls).toHaveLength(1));
  fireEvent.keyDown(screen.getByLabelText("Shared link description"), {
    key: "Enter",
  });
  fail(new Error("Failed to fetch"));

  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      saveFailure("title and the description"),
    ),
  );
  expect(calls).toHaveLength(1);
});

test("keeps the message of a failed title while the description is saved", async () => {
  let finish = () => {};
  let isOffline = true;
  await renderModal({
    onUpdate: () =>
      isOffline
        ? Promise.reject(new Error("Failed to fetch"))
        : new Promise((resolve) => (finish = resolve)),
  });
  fireEvent.click(button("Edit title"));
  fireEvent.click(button("Edit description"));
  fireEvent.click(button("Save title"));
  const alert = await screen.findByRole("alert");
  const title = screen.getByLabelText("Shared link title");
  // A screen reader repeats a message that leaves the page for a moment.
  const changes: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const { type, target, removedNodes } of records) {
      if ([...removedNodes].includes(alert)) changes.push("message removed");
      if (type === "attributes" && target === title) changes.push("title mark");
    }
    if (document.querySelector('[aria-label="Save title"] [role="status"]')) {
      changes.push("title spinner");
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["aria-invalid", "aria-describedby"],
  });
  onTestFinished(() => observer.disconnect());

  isOffline = false;
  fireEvent.click(button("Save description"));
  await waitFor(() => expect(isSpinning("Save description")).toBe(true));
  expect(screen.getByRole("alert")).toBe(alert);
  finish();
  await waitFor(() => expect(button("Save title").disabled).toBe(false));

  expect(screen.queryByLabelText("Shared link description")).toBeNull();
  expect(screen.getByRole("alert")).toBe(alert);
  expect(alert.textContent).toBe(saveFailure("title"));
  expect(changes).toEqual([]);
});
