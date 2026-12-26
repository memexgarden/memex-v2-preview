/** A save of a page that the person already has uses the stored copy. */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  NOTE_TEXT,
  NO_CALLS,
  OTHER_HTML,
  PAGE_HTML,
  SITE_HTML,
  TIMEOUT_MS,
  TITLE,
  setupStoredPageSaves,
} from "./test-stored-page-saves";

describe("a note on a page that the person already has", () => {
  it.each(["online", "offline", "forbidden"] as const)(
    "does not get the page again while the site is %s",
    async (site) => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const first = await test.callsOf(() => test.savePage(user));
      expect(first.calls).toEqual([1, 0, 1]);
      const pageId = first.result.entity.id;
      const [libraryBefore, creditsBefore] = await Promise.all([
        test.library(user),
        test.credits(user),
      ]);
      expect(libraryBefore).toEqual([
        expect.objectContaining({
          content_id: pageId,
          scope: "shared-public-web",
        }),
      ]);

      test.web.site = site;
      const note = await test.callsOf(() => test.saveNote(user, pageId));

      expect(note.calls).toEqual(NO_CALLS);
      expect(await test.pagesOfNote(note.result.entity.id)).toEqual([pageId]);
      expect(await test.library(user)).toEqual(libraryBefore);
      expect(await test.credits(user)).toBe(creditsBefore);
    },
    TIMEOUT_MS,
  );

  it(
    "keeps the ID, the scope and the evidence of a personal copy",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const { entity } = await test.savePersonalPage(user);
      const before = await test.library(user);
      expect(before).toEqual([
        expect.objectContaining({
          content_id: entity.id,
          owner: user.id,
          scope: "user-scoped-web",
        }),
      ]);

      // The client cannot change what the copy is.
      const note = await test.callsOf(() =>
        test.saveNote(user, entity.id, {
          html: PAGE_HTML,
          public_web_scope: "shared-public-web",
          public_web_detection_evidence: [],
        }),
      );

      expect(note.calls).toEqual(NO_CALLS);
      expect(await test.pagesOfNote(note.result.entity.id)).toEqual([
        entity.id,
      ]);
      expect(await test.library(user)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "stays on the copy that it names when the person has two",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const shared = await test.savePage(user);
      const personal = await test.savePersonalPage(user, OTHER_HTML);
      expect(shared.entity.id).not.toBe(personal.entity.id);
      expect(await test.library(user)).toHaveLength(2);

      for (const { entity } of [personal, shared]) {
        const note = await test.callsOf(() => test.saveNote(user, entity.id));
        expect(note.calls).toEqual(NO_CALLS);
        expect(await test.pagesOfNote(note.result.entity.id)).toEqual([
          entity.id,
        ]);
      }
    },
    TIMEOUT_MS,
  );
});

it(
  "does not use the personal copy of another person",
  async () => {
    const test = await setupStoredPageSaves();
    const [owner, other] = [await test.newUser(), await test.newUser()];
    const personal = await test.savePersonalPage(owner);

    const page = await test.callsOf(() => test.savePage(other));
    expect(page.calls).toEqual([1, 0, 1]);
    expect(page.result.entity.id).not.toBe(personal.entity.id);

    // The ID of the copy of the owner gives no access to it.
    await test.saveNote(other, personal.entity.id).catch(() => undefined);
    expect(
      (await test.library(other)).map((entry) => entry.content_id),
    ).toEqual([page.result.entity.id]);
  },
  TIMEOUT_MS,
);

describe("a save that failed because the site did not answer", () => {
  it(
    "uses the stored copy when the client sends it again",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      test.web.site = "offline";
      const pageId = randomUUID();
      await expect(test.saveNote(user, pageId)).rejects.toThrow("fetch failed");
      expect(await test.library(user)).toEqual([]);
      test.web.site = "online";
      const { entity } = await test.savePage(user);

      test.web.site = "offline";
      const note = await test.callsOf(() => test.saveNote(user, pageId));

      expect(note.calls).toEqual(NO_CALLS);
      expect(await test.pagesOfNote(note.result.entity.id)).toEqual([
        entity.id,
      ]);
      expect(await test.library(user)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
});

describe("the page is retrieved again", () => {
  it(
    "when its stored text is lost",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const { entity } = await test.savePersonalPage(user);
      const before = await test.library(user);
      await test.loseStoredText(entity.id);

      const second = await test.callsOf(() => test.savePersonalPage(user));

      expect(second.calls[0]).toBe(1);
      expect(await test.library(user)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "when the stored copy has almost no text",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      test.web.html = SITE_HTML.replace(
        /<article>[\s\S]*<\/article>/,
        `<article><h1>${TITLE}</h1></article>`,
      );
      await test.savePage(user);
      expect(await test.library(user)).toHaveLength(1);

      test.web.html = SITE_HTML;
      const second = await test.callsOf(() => test.savePage(user));

      expect(second.calls).toEqual([1, 0, 1]);
    },
    TIMEOUT_MS,
  );

  it(
    "when the person reads another text now",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      await test.savePage(user);

      const second = await test.callsOf(() =>
        test.savePage(user, { html: OTHER_HTML }),
      );

      expect(second.calls[0]).toBe(1);
    },
    TIMEOUT_MS,
  );
});

it(
  "a linked article uses only a shared copy",
  async () => {
    const test = await setupStoredPageSaves();
    const user = await test.newUser();
    const personal = await test.savePersonalPage(user);

    const first = await test.callsOf(() => test.saveLinkedArticle(user));
    expect(first.calls).toEqual([1, 0, 1]);
    const shared = first.result.entity;
    expect(shared.id).not.toBe(personal.entity.id);
    const both = await test.library(user);
    expect(
      Object.fromEntries(both.map((page) => [page.content_id, page.scope])),
    ).toEqual({
      [personal.entity.id]: "user-scoped-web",
      [shared.id]: "shared-public-web",
    });

    test.web.site = "offline";
    const second = await test.callsOf(() => test.saveLinkedArticle(user));
    expect(second.calls).toEqual(NO_CALLS);
    expect(second.result.entity.id).toBe(shared.id);
    expect(await test.library(user)).toEqual(both);
  },
  TIMEOUT_MS,
);

it(
  "a self-hosted instance stores the text that the browser sends again",
  async () => {
    const test = await setupStoredPageSaves();
    const user = await test.newUser();
    await test.savePageSelfHosted(user, PAGE_HTML);
    const [before] = await test.library(user);

    await test.savePageSelfHosted(
      user,
      PAGE_HTML.replace("</article>", `<p>${NOTE_TEXT}</p></article>`),
    );

    const [after, ...others] = await test.library(user);
    expect(others).toEqual([]);
    expect(after.content_id).toBe(before.content_id);
    expect(after.html).not.toEqual(before.html);
  },
  TIMEOUT_MS,
);

describe("a second save of a page", () => {
  it(
    "uses the stored copy without a charge",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const { entity } = await test.savePage(user);
      const before = await Promise.all([
        test.library(user),
        test.credits(user),
      ]);

      test.web.site = "offline";
      const second = await test.callsOf(() => test.savePage(user));

      expect(second.calls).toEqual(NO_CALLS);
      expect(second.result).toMatchObject({
        isNew: false,
        entity: { id: entity.id, title: TITLE },
      });
      expect(
        await Promise.all([test.library(user), test.credits(user)]),
      ).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "adds only a publish date that the stored copy does not have",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const { entity } = await test.savePage(user);
      const [before] = await test.library(user);
      expect(before.published_at).toBeNull();

      const publishedAt = Date.UTC(2026, 9, 16);
      await test.saveNote(user, entity.id, {
        title: "Romanesque art",
        published_at: publishedAt,
      });

      expect(await test.library(user)).toEqual([
        { ...before, published_at: publishedAt },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "at the same time as the first one gives one page and one charge",
    async () => {
      const test = await setupStoredPageSaves();
      const user = await test.newUser();
      const single = await test.newUser();
      await test.savePage(single);

      const saved = await Promise.all([
        test.savePage(user),
        test.savePage(user),
      ]);

      expect(new Set(saved.map(({ entity }) => entity.id)).size).toBe(1);
      expect(await test.library(user)).toHaveLength(1);
      expect(await test.credits(user)).toBe(await test.credits(single));
    },
    TIMEOUT_MS,
  );
});
