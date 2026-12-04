# Android emulator integration

TagAI's coding agent can install and launch an APK in the separately managed
[FritzGilo69/Emulator_Android](https://github.com/FritzGilo69/Emulator_Android)
session manager. This is a real remote emulator operation, not a simulated
success response.

## Configure the TagAI server

Set these environment variables on the machine running the TagAI backend:

- `TAGAI_ANDROID_EMULATOR_URL`: the session-manager base URL. Use HTTPS for
  remote hosts; plain HTTP is accepted only for loopback addresses.
- `TAGAI_ANDROID_EMULATOR_OWNER`: a stable, non-secret owner identifier. It
  must match the authenticated identity used by the session manager.

The session manager must separately be configured with a strong
`SESSION_OWNER_HMAC_SECRET` (at least 32 characters) and a valid
`SESSION_EMULATOR_IMAGE`. Do not put the HMAC secret in TagAI's browser
settings, project files, or model prompts. Keep the session-manager service
behind an authenticated reverse proxy when it is reachable remotely.

Restart TagAI after changing its server environment. The emulator URL must be
reachable from the TagAI server process, not merely from the user's browser.

## Run an APK from the agent

1. Open the Android project in TagAI and build its APK using the project's
   normal build process.
2. Switch the agent to Auto mode and ask it to install and launch the APK.
3. The agent uses the `android_emulator` action with:
   `operation=install_launch`, a project-relative `apkPath`, and the exact
   Android `packageName`.
4. TagAI creates or reuses the authenticated user's emulator session, uploads
   the APK (maximum 256 MiB), asks the emulator to install it, launches the
   package, and returns the session ID and gateway URL.

The APK must be a regular file inside the selected project. Symlinks,
path traversal, non-APK paths, invalid package IDs, non-HTTPS remote URLs,
and URLs containing embedded credentials are rejected. Session lifetime,
container resource limits, APK installation, and session cleanup remain
enforced by the Android session manager.

## Current boundaries

- The returned gateway URL can be opened separately to use the emulator's
  browser-based WebRTC screen and input interface.
- Screenshot capture and UI hierarchy retrieval are connected to the agent's
  visual-review loop. A vision-capable model must be configured for screenshot
  interpretation; otherwise the hierarchy is retained and the missing vision
  capability is reported explicitly.
- The first integration does not automatically stop a session after visual
  acceptance. Windows Sandbox guest execution remains a separate integration.
- The Windows emulator still requires its dedicated interactive self-hosted
  Windows Sandbox runner. A hosted CI job cannot provide that visible guest
  desktop.
