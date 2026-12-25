# Android alpha

> Status: 0.1.10 released 2026-12-25; 0.1.5 was never released
>
> Last reviewed: 2026-12-24

The Android application lives in [`apps/mobile`](../../apps/mobile/README.md), with its own npm package and lockfile. Version 0.1.3 replaces the limited native notes/chat screens with the existing Next.js website in React Native WebView. The website remains at the repository root. Its responsive navigation, Milkdown rich editor, PDF.js renderer, chat, calendar, quizzes and settings are used directly inside the app.

## Workspace and themes

The app opens `/notes` on `https://oghmanotes.ie`, or the development origin selected when bundling. The app opens directly into notes or sign-in. App logos return to notes or login, with no marketing homepage in the app flow. Workspace navigation remains inside the app. External web links open through Android. PDFs opened from the notes library render inside the existing viewer using authenticated bytes from the same-origin upload API; they do not launch a separate PDF application. The viewer mounts pages near the scroll position, releases offscreen canvases and caps canvas pixel density at 2.

The website owns typography, appearance and account theme persistence. A small native bridge reports its resolved light/dark theme to the Android status bar, loading/error screens and update sheet. Outside the Android app, the bridge has no visible UI. The APK still needs updating when native capabilities change; web interface fixes arrive with website deployments.

## Authentication

Email/password sign-in uses the website form and ordinary WebView cookies. Google and GitHub use the existing Auth.js browser providers and account linking. The provider buttons send only the provider name to the native shell, which opens the existing external-browser OAuth flow. This keeps provider sign-in outside the embedded browser.

The browser handoff keeps a random verifier in SecureStore across process restarts. A 120-second single-use Redis grant is bound to its SHA-256 challenge. Only the code and state return through the verified Android App Link
`https://oghmanotes.ie/auth/mobile/callback`. Custom URI schemes cannot complete
this handoff. HTTPS redemption checks the active account and the session version
observed when the grant was issued. The native intent filter and server
association must ship together; see [security rollout](../operations/security-rollout.md)
for the signing fingerprint and device verification gate. The dedicated native web-session module installs that cookie with HttpOnly, Secure and SameSite attributes in Android CookieManager and flushes it before opening the workspace. Session cookies never pass through page JavaScript or URLs.

An existing alpha session transfers to the WebView once. The old SecureStore session is removed only after successful transfer, preventing an old native session from signing the user back in after website logout. Previous native draft keys remain on the device; the web editor does not import those drafts. New edits use the website's existing save and recovery behaviour.

Native cookie installation accepts only the exact production and development HTTPS origins. Native bridge messages cover Google/GitHub sign-in, the update screen, the resolved light/dark theme, and the offline reader (`offline-open`, `offline-account`, `offline-save`). The shell checks each message's source origin, size (512 bytes, or 250 kB for `offline-save`) and payload against a strict schema before acting. File, content, intent, JavaScript, blob and data navigation is blocked, as are URLs with credentials. The website confirms the signed-in account for the offline reader once per page rather than on every navigation; an account switch goes through `/login`, a full reload or sign-out in settings, which all reset it.

## In-app updates

Updates are available on login and in Settings inside the app. A quiet notice announces a newer Android version. Checks happen at startup and at most every 30 minutes on foregrounding. Downloading requires a tap and supports progress, cancellation and retry without interrupting the workspace.

Updates always use the production HTTPS download endpoint. The native updater streams into private cache and checks size, SHA-256, package, versionCode and signing identity before offering installation through a read-only content URI. Android requires confirmation and may first require permission to install apps from OghmaNotes. Returning from permission settings never starts installation automatically. A cancelled installer can be reopened. Process death requires a fresh download.

The release manifest must include a positive integer `versionCode`. The `/downloads` page and the in-app updater both reject a manifest without it, and the Docker build refuses a manifest with a bad `versionCode`, size or hash.

Version 0.1.2 was the first build with the updater. Earlier installations need a manual APK update. The package and release signing identity stay the same. The downloads page remains linked only from the website footer.

## Limits and verification

The web workspace requires a connection for initial loading and sync. It has no offline library sync, push notifications or silent installation. Rendering and keyboard behaviour depend on Android System WebView. Browser viewport tests cannot establish physical-device keyboard, OAuth return or APK installer behaviour.

For a release, run mobile type checking and contract tests, root type checking and focused web tests, then build and inspect a signed non-debuggable APK. Verify editor input/save, inline PDF canvases, light/dark themes and phone-width overflow with rendered browser evidence. Check the APK package, version, signing certificate, declared permissions and 16 KB alignment before staging.

Version 0.1.3 passed the signed Android build, mobile TypeScript and 24 mobile contract tests, root production build and focused authentication/PDF/bridge tests. Browser checks at 390 × 844 pixels verified real editor input and save requests, inline PDF rendering, zoom, theme messages, sign-in/update actions and no page overflow or marketing homepage links. A 24-page PDF retained three canvases near the beginning and end, releasing the first canvas after scrolling. APK package/version, existing signing certificate and 16 KB alignment passed. These tests used synthetic browser fixtures, not a physical Android device.

The APK is a release artifact. Its checksum manifest is tracked and website images fetch the pinned, verified GitHub release. `/downloads` is noindex, not private authentication. Build, signing and hosting instructions are in the [mobile README](../../apps/mobile/README.md).

## 0.1.4 offline notes and mobile navigation

Status: release source for Android alpha 0.1.4. The tracked release manifest
identifies the APK served by each website deployment. The APK and accompanying
website changes are both required for offline notes; this does not enable Expo OTA.

On phones, `/notes` opens the library directly. Note routes still open the
editor, and the labelled Notes button opens the library drawer. Main navigation
has a search action, larger destination tiles and a separate offline-notes
entry. Desktop keeps its split workspace.

Offline reading is explicit and read-only. Save an ordinary note with the
download action in its editor header. Unsaved changes disable that action.
The native reader shows the downloaded title, Markdown text and sync timestamp,
supports title filtering and lets the user remove one or all downloaded copies.
Refresh a copy by saving it offline again while connected. This is not background
library sync or offline editing. PDFs, attachments and embedded images are not
downloaded, and reader links do not open network resources. No notifications,
permission prompts or study reminders were added.

The loading and error screens can open the native reader without loading the
website. Copies live in origin-specific private app storage, with Android backup
still disabled. They are removed on sign-out, arrival at login or register,
or account changes. A cold offline launch can read the previous account's saved
copies until one of those events occurs. Removing a download does not delete the
online note. Storage is bounded to 100 notes, 200,000 characters per note and
500,000 characters for the serialized library; hitting a limit asks the user to
remove downloads rather than silently evicting them.

The app advertises `OghmaNotesAndroid/<version> OghmaNotesOffline/1` in its user agent. From the next JavaScript bundle the version is read from the installed APK; 0.1.6 bundles before that still report the hardcoded `0.1.5`. Older APKs do not get
offline controls. The bridge accepts bounded snapshots only from the configured
origin. `GET /api/notes/:id/offline` binds the snapshot to the authenticated owner,
excludes deleted notes, folders and attachments, and returns `private, no-store`.
No session cookies or tokens cross the JavaScript bridge. Account checks and
serialized storage writes prevent late downloads from restoring signed-out data.

Verification on 2026-09-14: root/mobile type checks, 1,632 web/MCP tests, 32 mobile
contract tests, full ESLint, translation audit and Android JavaScript export passed.
The signed APK built successfully with package `ie.oghmanotes.alpha`, versionCode
5 and the existing alpha signing certificate. Backup is disabled, the release is
not debuggable, no notification permission is declared, and 16 KB ZIP alignment passed. Isolated
browser fixtures exercised the real navigation components at 320px and 390px in
both themes, including menu dismissal and overflow. These fixtures used synthetic
state, not an authenticated workspace or native device. The repository i18n audit
passes after adding the missing `Zoom in` and `Zoom out` labels. The new labels
have English fallback values in the locale catalogs.

Physical-device follow-up for this alpha: save a note, use airplane mode, force-close and reopen, read the saved copy,
remove it, reconnect, sign out and switch accounts. Confirm that the native
reader does not interrupt an open editor or make network requests for note
images. Keyboard, OAuth-return and APK-installer behaviour remain unverified on a physical phone for this update.

## 0.1.5 EAS Update preparation

Status: superseded by 0.1.6 and never released; notes from 2026-09-25. Version 0.1.5 adds the
`expo-updates` native module to the existing signed APK build. It will use the
public project ID of [foxscope/oghmanotes-alpha](https://expo.dev/accounts/foxscope/projects/oghmanotes-alpha), the `production` update channel
for the production website origin, and the app version as its runtime version.
The current 0.1.4 APK has no EAS Update client and cannot receive these updates.
The Expo project is linked in `apps/mobile/app.config.ts`. No OTA update or 0.1.5
APK has been published. The Expo `production` channel is linked to its
`production` branch, with no updates published yet. The [mobile README](../../apps/mobile/README.md)
owns the build and publishing steps.

Local verification on 2026-09-25: the signed 0.1.5 APK built successfully with
package `ie.oghmanotes.alpha` and versionCode 6. Its signing certificate matches
the published 0.1.4 APK. The packaged Android manifest contains the Expo update
URL, `production` channel and runtime version `0.1.5`. The APK verifies, is not
debuggable and passes 16 KB ZIP alignment. The only permission added since 0.1.4
is `ACCESS_NETWORK_STATE`. Mobile type checking, 32 contract tests, Expo dependency
compatibility and Android JavaScript export passed. Installation on a device and
OTA delivery still need verification.

### Edge-to-edge frame

Added to the unreleased 0.1.5 source on 2026-09-27. The shell pads only the
top and sides, so the workspace runs under Android's gesture bar. It injects
the bar's height into the page as `--oghma-inset-bottom` (zero while the
keyboard is open). The website combines it with `env(safe-area-inset-bottom)`
into `--safe-bottom`. On phones, the navigation dock floats over scrolling
pages, which end with a `mobile-dock-clearance` spacer. Chat keeps the dock
below its composer. Deploy the website change before shipping an APK or OTA
update containing this shell change. Otherwise the current website places
the dock over the gesture bar. The 0.1.4 shell keeps working with the new
website because it never injects the inset. Not yet checked on a physical
device.

EAS Update covers bundled React Native JavaScript and assets compatible with
the installed native runtime. The WebView still loads website changes from the
deployed site. Native capability changes continue through the signed APK
release flow and the existing verified APK updater. A separate Dev app and
update channel are outside this preparation.

## References

- [React Native WebView guide](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Guide.md)
- [React Native WebView reference](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md)
- [Expo browser authentication](https://docs.expo.dev/versions/latest/sdk/webbrowser/)
- [Local native builds](https://docs.expo.dev/guides/local-app-development/)

## 0.1.9 offline start

Status: released 2026-12-24 as GitHub prerelease `android-alpha-v0.1.9`, versionCode 10.
Starting the app with no connection now keeps the recovery screen and the way
into offline notes. In 0.1.8 that screen disappeared again straight away. It also
updates React Native to 0.88.2 and the SDK 58 native modules. As a native release
it has a new runtime version, so OTA updates for 0.1.8 do not reach it.

Verification on 2026-12-24: 33 contract tests and type checking passed. The
signed APK has package `ie.oghmanotes.alpha`, versionCode 10, versionName 0.1.9
and the `production` update channel. Its v2 signing certificate and permissions
match 0.1.8, and it passes 16 KB ZIP alignment.

## 0.1.8 Expo SDK 58

Status: released 2026-12-03 as GitHub prerelease `android-alpha-v0.1.8`, versionCode 9.
It moves the app from Expo SDK 57 to 58: React Native 0.88.1, React 19.3,
react-native-webview 14 and the SDK 58 Expo modules. There are no feature
changes. As a native release it has a new runtime version, so OTA updates
published for 0.1.7 do not reach it, and it needs no OTA update of its own.

react-native-webview 14.0.1 defaults its extra-props generic to `undefined`,
which collapses `WebViewProps` to `never`, so `App.tsx` passes `WebView<object>`
explicitly.

Verification on 2026-12-03: type checking on TypeScript 7 and 6, 33 contract
tests and expo-doctor passed. The signed APK has package `ie.oghmanotes.alpha`,
versionCode 9, versionName 0.1.8, runtime version 0.1.8 and the `production`
update channel. Its v2 signing certificate and its permissions match 0.1.7, and
it passes 16 KB ZIP alignment. It installs over 0.1.7 on an Android 16 emulator.
An x86_64 build of the same tree launched there, loaded the website sign-in page
and showed the native update screen in light and dark themes. The release APK
is ARM only and has not been launched on a physical phone.

## 0.1.7 design refresh

Status: released 2026-11-10 as GitHub prerelease `android-alpha-v0.1.7`, versionCode 8.
It carries the native changes merged since 0.1.6: the Atlas design pass and the
removal of the dead native screens. The phone layout changes that ship with it
(bottom-sheet drawers, the notes outline, the day strip) are website changes and
reach 0.1.6 installs through the WebView too.

Verification on 2026-11-10: mobile type checking and contract tests passed in
the build script. The signed APK has package `ie.oghmanotes.alpha`, versionCode 8
and versionName 0.1.7. Its v2 signing certificate matches 0.1.6, its permissions
are unchanged from 0.1.6, and it passes 16 KB ZIP alignment. Installation over
0.1.6 has not been checked on a physical phone.

## 0.1.6 authentication patch

Status: released 2026-10-15 as GitHub prerelease `android-alpha-v0.1.6`, built
from main at `a1a7ac37`. The native version is 0.1.6 and versionCode 7. It adds a
verified HTTPS App Link intent filter and a separate Expo runtime from 0.1.5. An
OTA update cannot add this filter. The
[security rollout](../operations/security-rollout.md) owns the certificate,
association, native build and device-verification gates.

Verification on 2026-10-15: mobile type checking and 33 contract tests passed.
The signed APK has package `ie.oghmanotes.alpha`, versionCode 7, runtime version
`0.1.6` and the `production` update channel. Its v2 signing certificate matches
0.1.4 and the published `assetlinks.json`. The manifest declares an
auto-verified `https://oghmanotes.ie/auth/mobile/callback` filter. The APK is not
debuggable and passes 16 KB ZIP alignment. The only permission added since 0.1.4
is `ACCESS_NETWORK_STATE`. Google's Digital Asset Links API returns the package
and fingerprint for `oghmanotes.ie`. Installation, provider sign-in return and
OTA delivery have not been checked on a physical phone.

## 0.1.10 deadline reminders

Status: released 2026-12-25 as GitHub prerelease `android-alpha-v0.1.10`, versionCode 11.
It needed a new APK, because `expo-notifications` is a native module.

Verification on 2026-12-25: 35 contract tests and type checking passed. The
signed APK has the same v2 signing certificate as 0.1.9 and passes 16 KB ZIP
alignment. On an Android 16 emulator it installed over the published 0.1.9, stayed
signed in and set its reminders. It has not been run on a physical phone.
`expo-notifications` adds permissions 0.1.9 did not have: notifications, start
after reboot, wake lock, Google push messages, install referrer and launcher badges.

The phone sets its own reminders 48 and 3 hours before a Canvas assignment is due. No push service or server job is involved. The website reads `GET /api/assignments/reminders` on load, when the app comes back to the front and when planner data changes, then passes the list over the bridge as `oghma:reminders`. The app replaces its whole set each time. The list leaves out work that is handed in, marked done or in an archived course.

A phone reminder cannot ask Canvas again when it fires, so its text says when Canvas was last checked. `app.assignments.canvas_checked_at` holds that time. If any listed assignment was checked more than 6 hours ago, the website runs a normal assignment sync first, at most every 30 minutes. Assignments with no check time get no reminder until the next sync.

The app asks once, the first time there is something to remind about. **Settings → Deadline reminders** opens the choice again. Signing out or changing account clears every reminder. Tapping one opens the planner.

The new app adds `OghmaNotesReminders/1` to its user agent. The website does nothing extra for older apps and browsers.

Android may deliver a reminder up to an hour late, because the app does not ask for exact alarms.
