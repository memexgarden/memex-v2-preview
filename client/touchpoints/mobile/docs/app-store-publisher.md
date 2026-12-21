# Memex Mobile App Store Publisher Pack

This document captures the metadata, permission descriptions, and submission checklist for publishing `client/touchpoints/mobile` as **Memex**.

## App Identity

- App name (display): `Memex`
- Bundle ID (iOS): `garden.memex.go.main`
- Package ID (Android): `garden.memex.mobile`
- Version: the platform's `mobileApp.ios.version` or `mobileApp.android.version` in `config/release-version.json`. Set `EXPO_MOBILE_APP_VERSION_OVERRIDE` to override it.

## App Store Connect Metadata (en-US)

- Name: `Memex`
- Subtitle: `Save and reuse web research`
- Promotional text: `Capture links from any app and instantly organize them for search and writing.`
- Description:

    `Memex helps you capture, organize, and reuse what you read online. Save links from your browser and other apps, open your library on mobile, and quickly find information later. Memex is built for creators and researchers who want a dependable workflow for collecting and revisiting web knowledge.`

- Keywords: `research,bookmarks,read later,knowledge,notes,web saver,productivity`
- Support URL: `https://memex.garden/`
- Marketing URL: `https://memex.garden/`
- Privacy Policy URL: `https://memex.garden/privacy`
- Category: `Productivity` (recommended)

## App Review Information

- Contact first name: `Memex`
- Contact last name: `Support`
- Contact phone: `TBD`
- Contact email: `TBD`
- Demo account needed: `No` (recommended)
- Notes for reviewer:

    `The app includes a share extension ("Memex - Share") for saving links from other apps. The main app opens the Memex dashboard and syncs saved content with the user's account.`

## Export Compliance

- Non-exempt encryption usage: `No`
- Configured in app: `ITSAppUsesNonExemptEncryption = false`

## Permission Declarations

Configured in:

- `/client/touchpoints/mobile/app.base.json`
- `/client/touchpoints/mobile/ios/memex/Info.plist`
- `/client/touchpoints/mobile/android/app/src/main/AndroidManifest.xml`

iOS usage descriptions:

- `NSCameraUsageDescription`: `Memex uses the camera to let you attach photos to saved content.`
- `NSMicrophoneUsageDescription`: `Memex uses the microphone when you record audio from supported capture flows.`
- `NSPhotoLibraryUsageDescription`: `Memex uses your photo library so you can attach images to saved content.`
- `NSPhotoLibraryAddUsageDescription`: `Memex can save exported images to your photo library when you choose to.`

Android permissions:

- `android.permission.INTERNET`
- `android.permission.VIBRATE`
- `android.permission.RECORD_AUDIO`
- `android.permission.MODIFY_AUDIO_SETTINGS`

Blocked Android permissions (to avoid unnecessary store declarations):

- `android.permission.READ_EXTERNAL_STORAGE`
- `android.permission.WRITE_EXTERNAL_STORAGE`
- `android.permission.SYSTEM_ALERT_WINDOW`

## App Privacy (Apple questionnaire draft)

Draft entries to confirm before submitting:

- Data linked to user:
    - Contact info: `Email address` (account login)
    - User content: `Saved links, notes, and highlights`
    - Identifiers: `Account/user ID`
    - Diagnostics: `Crash data` (Sentry)
- Tracking: `No`
- Data used for advertising: `No`

## Icon Assets

Source logo:

- `/client/src/files/icons/logo-128.webp`

Generated app assets:

- `/client/touchpoints/mobile/assets/images/icon.png` (1024x1024)
- `/client/touchpoints/mobile/assets/images/android-icon-foreground.png` (512x512)
- `/client/touchpoints/mobile/assets/images/android-icon-monochrome.png` (432x432)
- `/client/touchpoints/mobile/assets/images/splash-logo.png` (363x419)
- `/client/touchpoints/mobile/assets/images/favicon.png` (64x64)
- `/client/touchpoints/mobile/ios/memex/Images.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png` (1024x1024)

## Screenshots Checklist (before upload)

- iPhone 6.9" display screenshots
- iPhone 6.5" display screenshots
- iPad Pro 13" screenshots (if iPad support enabled)

## Final Submission Checklist

1. Build release binaries (`EAS` or native CI).
2. Verify icon appears on device and in TestFlight build.
3. Verify share extension appears in iOS share sheet.
4. Confirm privacy questionnaire answers against real telemetry and data flows.
5. Submit metadata, screenshots, and build in App Store Connect.
