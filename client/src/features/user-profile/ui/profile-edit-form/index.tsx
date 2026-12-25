import { Spinner } from "@/features/core/ui/coss/spinner";
import { Avatar } from "@/features/core/ui/components/user-profile-identity";
import Icon from "@/features/core/ui/components/icon";
import { cn } from "@/features/core/ui/coss/lib/utils";

import { Input } from "@/features/core/ui/coss/input";
import { Alert } from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";

import { Textarea } from "@/features/core/ui/coss/textarea";

import type { ChangeEvent, RefObject, SyntheticEvent } from "react";

import type { TaskState } from "@app/common/features/core/logic/logic";
import {
  MemexHandleField,
  type MemexHandleValidationResult,
} from "@/features/user-profile/ui/memex-handle-field";
import {
  ProfileSocialLinksSection,
  type ProfileSocialLinksSectionProps,
} from "@/features/user-profile/ui/profile-edit-form/profile-social-links-section";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { CameraIcon, ImageIcon } from "@/features/icons/ui";

export interface UserProfileEditFormProps extends ProfileSocialLinksSectionProps {
  variant?: "default" | "publicOverlay";
  userDisplayName: string;
  userInitials: string;
  avatarSrc?: string | null;
  bannerSrc?: string | null;
  email?: string | null;
  showEmail: boolean;
  hideMemexHandleUntilDisplayName?: boolean;
  displayName: string;
  bio: string;
  memexHandle: string;
  profileEditError: string | null;
  isLifetimePlan: boolean;
  currentUserId?: string | null;
  currentMemexHandle?: string | null;
  checkMemexHandleAvailability?: (params: {
    handle: string;
    currentUserId?: string | null;
  }) => Promise<boolean>;
  uploadUserAvatarState: TaskState;
  uploadUserBannerState?: TaskState;
  avatarFileInputRef: RefObject<HTMLInputElement | null>;
  bannerFileInputRef?: RefObject<HTMLInputElement | null>;
  onAvatarClick: () => void;
  onBannerClick?: () => void;
  onAvatarFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onBannerFileChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onDisplayNameChange: (displayName: string) => void;
  onBioChange: (bio: string) => void;
  onMemexHandleChange: (memexHandle: string) => void;
  onMemexHandleValidationChange?: (result: MemexHandleValidationResult) => void;
  onLifetimeHandleUpgrade: () => void;
}

function hideBrokenAvatar(event: SyntheticEvent<HTMLImageElement>) {
  event.currentTarget.hidden = true;
}

function showLoadedAvatar(event: SyntheticEvent<HTMLImageElement>) {
  event.currentTarget.hidden = false;
}

export function UserProfileEditForm(props: UserProfileEditFormProps) {
  const { avatarFileInputRef, bannerFileInputRef } = props;

  const isPublicOverlay = props.variant === "publicOverlay";
  const showMemexHandleField =
    !props.hideMemexHandleUntilDisplayName ||
    props.displayName.trim().length > 0;
  const uploadUserBannerState = props.uploadUserBannerState ?? "pristine";
  const showBannerUpload =
    bannerFileInputRef != null &&
    props.onBannerClick != null &&
    props.onBannerFileChange != null;

  return (
    <div
      data-profile-edit-variant={props.variant ?? "default"}
      className={cn(
        "grid items-start w-full gap-6 max-sm:grid-cols-1",
        isPublicOverlay ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-5 max-w-xl",
      )}
    >
      {showBannerUpload ? (
        <>
          <Button
            type="button"
            aria-label="Change profile banner"
            onClick={props.onBannerClick}
            className={"h-auto sm:h-auto col-span-full w-full"}
          >
            {
              <>
                <div className="relative h-32 w-full overflow-hidden bg-muted">
                  <span aria-hidden="true">
                    {isPublicOverlay ? (
                      <CameraIcon
                        size={isPublicOverlay ? "28px" : "24px"}
                        className="shrink-0"
                      />
                    ) : (
                      <ImageIcon
                        size={isPublicOverlay ? "28px" : "24px"}
                        className="shrink-0"
                      />
                    )}
                  </span>
                  {props.bannerSrc ? (
                    <img
                      className="absolute inset-0 size-full object-cover"
                      src={props.bannerSrc}
                      alt=""
                      onLoad={showLoadedAvatar}
                      onError={hideBrokenAvatar}
                    />
                  ) : null}
                  <span>
                    <span>
                      {uploadUserBannerState === "running" ? (
                        <Spinner />
                      ) : (
                        <CameraIcon size="20px" className="shrink-0" />
                      )}
                    </span>
                  </span>
                </div>
              </>
            }
          </Button>
          <input
            ref={bannerFileInputRef}
            type="file"
            accept="image/*"
            onChange={props.onBannerFileChange}
            className={"hidden"}
          />
        </>
      ) : null}
      <div
        className={cn(
          "relative flex",
          isPublicOverlay
            ? "col-span-full -mt-12 pl-6"
            : "justify-center sm:col-span-1",
        )}
      >
        <Button
          type="button"
          aria-label="Change profile picture"
          onClick={props.onAvatarClick}
          className={"h-auto sm:h-auto w-auto"}
        >
          {
            <>
              <div className="relative">
                <Avatar
                  name={props.userDisplayName}
                  avatarSrc={props.avatarSrc ?? undefined}
                  fallback={props.userInitials}
                />
                <span>
                  <span>
                    {props.uploadUserAvatarState === "running" ? (
                      <Spinner />
                    ) : (
                      <CameraIcon size="20px" className="shrink-0" />
                    )}
                  </span>
                </span>
              </div>
            </>
          }
        </Button>
        <input
          ref={avatarFileInputRef}
          type="file"
          accept="image/*"
          onChange={props.onAvatarFileChange}
          className={"hidden"}
        />
      </div>
      <div
        data-profile-edit-section="true"
        className={cn(
          "flex flex-col gap-2 min-w-0",
          isPublicOverlay ? "col-span-full" : "sm:col-span-4",
        )}
      >
        <div className={"flex flex-col gap-1 min-w-0"}>
          <Input
            aria-label={"Display Name"}
            onChange={(event) => {
              event.stopPropagation();
              ((event) => props.onDisplayNameChange(event.target.value))(event);
            }}
            id="profile-display-name"
            value={props.displayName}
            placeholder="Anonymous User"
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
        {props.showEmail ? (
          <div className={"flex flex-col gap-1 min-w-0"}>
            <LazyTooltip
              render={<span className="inline-flex" />}
              side={"top"}
              content={"Reach out to support to change your Email"}
            >
              <Input
                aria-label={"Email address"}
                id="profile-email"
                value={props.email ?? ""}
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
            </LazyTooltip>
          </div>
        ) : null}
        {props.profileEditError && (
          <Alert variant="error" className="col-span-full">
            {props.profileEditError}
          </Alert>
        )}
      </div>
      {showMemexHandleField ? (
        <div
          data-profile-edit-section="true"
          className={"flex flex-col gap-1 min-w-0 col-span-full"}
        >
          <MemexHandleField
            id="profile-memex-handle"
            value={props.memexHandle}
            isLifetimePlan={props.isLifetimePlan}
            currentUserId={props.currentUserId}
            currentMemexHandle={props.currentMemexHandle}
            checkAvailability={props.checkMemexHandleAvailability}
            onChange={props.onMemexHandleChange}
            onValidationChange={props.onMemexHandleValidationChange}
            onLifetimeHandleUpgrade={props.onLifetimeHandleUpgrade}
          />
        </div>
      ) : null}
      <div
        data-profile-edit-section="true"
        className={"flex flex-col gap-1 min-w-0 col-span-full"}
      >
        {!isPublicOverlay ? (
          <div className={"flex items-center justify-between gap-2"}>
            <span id="profile-bio-label">Bio</span>
            <Button
              variant="outline"
              size="xs"
              disabled={props.fetchXProfileState === "running"}
              onClick={props.onFetchProfileFromX}
              className={"flex-none"}
            >
              <Icon icon={"xLogo"} size="16px" />
              {props.fetchXProfileState === "running"
                ? "Fetching..."
                : "Fetch from"}
            </Button>
          </div>
        ) : null}
        <Textarea
          onChange={(event) => {
            event.stopPropagation();
            ((event) => props.onBioChange(event.target.value))(event);
          }}
          id="profile-bio"
          aria-label="Bio"
          value={props.bio}
          placeholder="Bio"
          rows={4}
          className={"min-h-24"}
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
          data-memex-text-area="true"
          data-memex-text-area-input="true"
        />
      </div>
      <ProfileSocialLinksSection
        isPublicOverlay={isPublicOverlay}
        twitterHandle={props.twitterHandle}
        socialLinks={props.socialLinks}
        savedOtherSocialLinkCount={props.savedOtherSocialLinkCount}
        fetchXProfileState={props.fetchXProfileState}
        unlinkXProfileState={props.unlinkXProfileState}
        defaultSocialLinksOpen={props.defaultSocialLinksOpen}
        onSocialLinkChange={props.onSocialLinkChange}
        onOtherSocialLinkChange={props.onOtherSocialLinkChange}
        onAddOtherSocialLink={props.onAddOtherSocialLink}
        onRemoveOtherSocialLink={props.onRemoveOtherSocialLink}
        onFetchProfileFromX={props.onFetchProfileFromX}
        onUnlinkProfileFromX={props.onUnlinkProfileFromX}
      />
    </div>
  );
}
