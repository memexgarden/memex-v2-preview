import Icon from "@/features/core/ui/components/icon";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { Input } from "@/features/core/ui/coss/input";
import { Button } from "@/features/core/ui/coss/button";
import { Accordion } from "@/features/core/ui/coss/accordion";
import { AccordionItem } from "@/features/core/ui/coss/accordion";
import { AccordionTrigger } from "@/features/core/ui/coss/accordion";
import { AccordionPanel } from "@/features/core/ui/coss/accordion";
import type { IconSource } from "@/features/icons/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { UserProfileSocialLinks } from "@app/common/features/users/types";
import {
  ChevronDownIcon,
  GlobeIcon,
  LinkIcon,
  PlusIcon,
  Trash2Icon,
} from "@/features/icons/ui";

const PROFILE_SOCIAL_LINK_FIELDS = [
  {
    key: "youtube",
    label: "YouTube",
    placeholder: "https://youtube.com/@username",
    icon: "youtubeLogo",
    originalImage: true,
  },
  {
    key: "substack",
    label: "Substack",
    placeholder: "https://example.substack.com",
    icon: "substackLogo",
    originalImage: true,
  },
  {
    key: "website",
    label: "Own Website",
    placeholder: "https://example.com",
    icon: GlobeIcon,
    originalImage: false,
  },
  {
    key: "reddit",
    label: "Reddit",
    placeholder: "https://reddit.com/user/username",
    icon: "reddit",
    originalImage: true,
  },
  {
    key: "tiktok",
    label: "TikTok",
    placeholder: "https://tiktok.com/@username",
    icon: "tiktokLogo",
    originalImage: true,
  },
  {
    key: "instagram",
    label: "Instagram",
    placeholder: "https://instagram.com/username",
    icon: "instagramLogo",
    originalImage: true,
  },
  {
    key: "facebook",
    label: "Facebook",
    placeholder: "https://facebook.com/username",
    icon: "facebook",
    originalImage: true,
  },
] as const satisfies ReadonlyArray<{
  key: EditableSocialLinkKey;
  label: string;
  placeholder: string;
  icon: IconSource;
  originalImage: boolean;
}>;

type EditableSocialLinkKey =
  | "website"
  | "facebook"
  | "reddit"
  | "tiktok"
  | "instagram"
  | "substack"
  | "youtube";

export interface ProfileSocialLinksSectionProps {
  twitterHandle: string;
  socialLinks: UserProfileSocialLinks;
  savedOtherSocialLinkCount: number;
  fetchXProfileState: TaskState;
  unlinkXProfileState: TaskState;
  defaultSocialLinksOpen?: boolean;
  onSocialLinkChange: (key: EditableSocialLinkKey, value: string) => void;
  onOtherSocialLinkChange: (index: number, value: string) => void;
  onAddOtherSocialLink: () => void;
  onRemoveOtherSocialLink: (index: number) => void;
  onFetchProfileFromX: () => void;
  onUnlinkProfileFromX: () => void;
}

export function ProfileSocialLinksSection(
  props: ProfileSocialLinksSectionProps & { isPublicOverlay: boolean },
) {
  const { isPublicOverlay } = props;

  return (
    <Accordion
      data-profile-edit-section="true"
      defaultValue={props.defaultSocialLinksOpen ? ["social-links"] : []}
      className={"col-span-full"}
    >
      <AccordionItem value="social-links">
        <div>
          <AccordionTrigger>
            <span className={"inline-flex items-baseline gap-2"}>
              Social Link Tree
              {!isPublicOverlay ? <span>Social Links</span> : null}
            </span>
            <ChevronDownIcon size="14px" className="shrink-0" />
          </AccordionTrigger>
        </div>
        <AccordionPanel>
          <div className={"flex flex-col gap-2 mt-2"}>
            <div className={"flex gap-2 items-center"}>
              <span className="w-7 shrink-0 flex justify-center">
                <Icon icon="xLogo" size="24px" originalImage />
              </span>
              <div className={"flex flex-1 flex-col gap-1 min-w-0"}>
                {props.twitterHandle ? (
                  <div className={"flex gap-2 items-center"}>
                    <Input
                      className="min-w-0 flex-1"
                      aria-label={"X.com"}
                      id="profile-x-com"
                      value={props.twitterHandle}
                      placeholder="@username"
                      disabled
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        event.nativeEvent.stopImmediatePropagation();
                      }}
                      onKeyUp={(event) => {
                        event.stopPropagation();
                        event.nativeEvent.stopImmediatePropagation();
                      }}
                      onKeyPress={(event) => {
                        event.stopPropagation();
                        event.nativeEvent.stopImmediatePropagation();
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                      }}
                      onChange={(event) => {
                        event.stopPropagation();
                      }}
                      data-memex-text-field="true"
                      data-memex-text-field-input="true"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={
                        props.unlinkXProfileState === "running" ||
                        props.fetchXProfileState === "running"
                      }
                      onClick={props.onUnlinkProfileFromX}
                      className={"flex-none"}
                    >
                      {props.unlinkXProfileState === "running"
                        ? "Unlinking..."
                        : "Unlink"}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={props.fetchXProfileState === "running"}
                    onClick={props.onFetchProfileFromX}
                    className={"justify-center"}
                  >
                    {props.fetchXProfileState === "running"
                      ? "Verifying..."
                      : "Verify X.com handle"}
                  </Button>
                )}
              </div>
            </div>
            {PROFILE_SOCIAL_LINK_FIELDS.map((field) => (
              <div key={field.key} className={"flex gap-2 items-center"}>
                <span className="w-7 shrink-0 flex justify-center">
                  <SourceIcon
                    icon={field.icon}
                    size="24px"
                    originalImage={field.originalImage}
                  />
                </span>
                <div className={"flex flex-1 flex-col gap-1 min-w-0"}>
                  <Input
                    aria-label={field.label}
                    onChange={(event) => {
                      event.stopPropagation();
                      ((event) =>
                        ((value) => {
                          props.onSocialLinkChange(field.key, value);
                        })(event.target.value))(event);
                    }}
                    id={`profile-social-${field.key}`}
                    value={props.socialLinks[field.key] ?? ""}
                    placeholder={field.placeholder}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      event.nativeEvent.stopImmediatePropagation();
                    }}
                    onKeyUp={(event) => {
                      event.stopPropagation();
                      event.nativeEvent.stopImmediatePropagation();
                    }}
                    onKeyPress={(event) => {
                      event.stopPropagation();
                      event.nativeEvent.stopImmediatePropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                    }}
                    data-memex-text-field="true"
                    data-memex-text-field-input="true"
                  />
                </div>
              </div>
            ))}
          </div>
          <div className={"flex flex-col gap-2 mt-3"}>
            <div className={"flex items-center justify-between gap-2"}>
              <span>Free form link</span>
              <Button
                variant="outline"
                size="xs"
                onClick={props.onAddOtherSocialLink}
                className={"flex-none"}
              >
                <PlusIcon size="16px" className="shrink-0" />
                {"Add link"}
              </Button>
            </div>
            {props.socialLinks.other.map((link, index) => (
              <div
                key={`profile-other-link-${index}`}
                className={"flex gap-2 items-center"}
              >
                <span className="w-7 shrink-0 flex justify-center">
                  <LinkIcon size="24px" className="shrink-0" />
                </span>
                <Input
                  className="min-w-0 flex-1"
                  aria-label={`Free form link ${index + 1}`}
                  onChange={(event) => {
                    event.stopPropagation();
                    ((event) =>
                      ((value) => {
                        props.onOtherSocialLinkChange(index, value);
                      })(event.target.value))(event);
                  }}
                  value={link}
                  placeholder="https://example.com"
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                  }}
                  onKeyUp={(event) => {
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                  }}
                  onKeyPress={(event) => {
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                  data-memex-text-field="true"
                  data-memex-text-field-input="true"
                />
                {index < props.savedOtherSocialLinkCount && (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      props.onRemoveOtherSocialLink(index);
                    }}
                    className={"flex-none"}
                  >
                    <Trash2Icon size="16px" className="shrink-0" />
                    {"Remove"}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
}
