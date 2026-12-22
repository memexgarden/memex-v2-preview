// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import {
  UserProfileEditForm,
  type UserProfileEditFormProps,
} from "@/features/user-profile/ui/profile-edit-form";

afterEach(cleanup);

async function renderForm(overrides: Partial<UserProfileEditFormProps> = {}) {
  const props: UserProfileEditFormProps = {
    userDisplayName: "Ada",
    userInitials: "A",
    email: "ada@example.com",
    showEmail: true,
    displayName: "Ada",
    bio: "Writes programs",
    memexHandle: "ada",
    twitterHandle: "",
    socialLinks: {
      website: "https://ada.example.com",
      facebook: null,
      reddit: null,
      tiktok: null,
      instagram: null,
      substack: null,
      youtube: null,
      other: ["https://one.example.com", "https://two.example.com"],
    },
    savedOtherSocialLinkCount: 1,
    profileEditError: null,
    isLifetimePlan: false,
    uploadUserAvatarState: "pristine",
    fetchXProfileState: "pristine",
    unlinkXProfileState: "pristine",
    avatarFileInputRef: createRef<HTMLInputElement>(),
    defaultSocialLinksOpen: true,
    onAvatarClick: vi.fn(),
    onAvatarFileChange: vi.fn(),
    onDisplayNameChange: vi.fn(),
    onBioChange: vi.fn(),
    onMemexHandleChange: vi.fn(),
    onSocialLinkChange: vi.fn(),
    onOtherSocialLinkChange: vi.fn(),
    onAddOtherSocialLink: vi.fn(),
    onRemoveOtherSocialLink: vi.fn(),
    onFetchProfileFromX: vi.fn(),
    onUnlinkProfileFromX: vi.fn(),
    onLifetimeHandleUpgrade: vi.fn(),
    ...overrides,
  };
  // The handle field checks its value after the first render.
  await act(async () => {
    renderInApp(
      <ThemeProvider theme="light">
        <UserProfileEditForm {...props} />
      </ThemeProvider>,
    );
  });
  return props;
}

const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("UserProfileEditForm social links", () => {
  it("shows one field for each provider in the display order", async () => {
    await renderForm();

    const fields = [
      ...document.querySelectorAll<HTMLInputElement>(
        'input[id^="profile-social-"]',
      ),
    ];
    expect(fields.map((field) => [field.ariaLabel, field.id])).toEqual([
      ["YouTube", "profile-social-youtube"],
      ["Substack", "profile-social-substack"],
      ["Own Website", "profile-social-website"],
      ["Reddit", "profile-social-reddit"],
      ["TikTok", "profile-social-tiktok"],
      ["Instagram", "profile-social-instagram"],
      ["Facebook", "profile-social-facebook"],
    ]);
    expect(screen.getByLabelText<HTMLInputElement>("Own Website").value).toBe(
      "https://ada.example.com",
    );
  });

  it("reports edits with the provider key or the link index", async () => {
    const props = await renderForm();

    change("Reddit", "https://reddit.com/user/ada");
    change("Free form link 2", "https://new.example.com");

    expect(props.onSocialLinkChange).toHaveBeenCalledExactlyOnceWith(
      "reddit",
      "https://reddit.com/user/ada",
    );
    expect(props.onOtherSocialLinkChange).toHaveBeenCalledExactlyOnceWith(
      1,
      "https://new.example.com",
    );
  });

  it("offers Remove only for saved free form links", async () => {
    const props = await renderForm();

    const remove = screen.getAllByRole("button", { name: "Remove" });
    expect(remove).toHaveLength(1);
    fireEvent.click(remove[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));

    expect(props.onRemoveOtherSocialLink).toHaveBeenCalledExactlyOnceWith(0);
    expect(props.onAddOtherSocialLink).toHaveBeenCalledOnce();
  });

  it("asks to verify the X handle when none is linked", async () => {
    const props = await renderForm();

    fireEvent.click(
      screen.getByRole("button", { name: "Verify X.com handle" }),
    );

    expect(props.onFetchProfileFromX).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("X.com")).toBeNull();
  });

  it("shows the linked X handle, and blocks Unlink while X data loads", async () => {
    await renderForm({ twitterHandle: "@ada", fetchXProfileState: "running" });

    expect(screen.getByLabelText<HTMLInputElement>("X.com").value).toBe("@ada");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Unlink" })
        .disabled,
    ).toBe(true);
  });

  it("blocks a second unlink while the first one runs", async () => {
    await renderForm({ twitterHandle: "@ada", unlinkXProfileState: "running" });

    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Unlinking..." })
        .disabled,
    ).toBe(true);
  });

  it("unlinks the X handle", async () => {
    const props = await renderForm({ twitterHandle: "@ada" });

    fireEvent.click(screen.getByRole("button", { name: "Unlink" }));

    expect(props.onUnlinkProfileFromX).toHaveBeenCalledOnce();
  });

  it("keeps the links closed by default", async () => {
    await renderForm({ defaultSocialLinksOpen: false });

    expect(screen.queryByLabelText("Own Website")).toBeNull();
    expect(screen.getByText("Social Links")).toBeTruthy();
  });

  it("omits the second section title in the public overlay", async () => {
    await renderForm({ variant: "publicOverlay" });

    expect(screen.queryByText("Social Links")).toBeNull();
    expect(screen.getByText("Social Link Tree")).toBeTruthy();
  });
});
