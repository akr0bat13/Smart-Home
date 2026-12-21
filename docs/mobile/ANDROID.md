# Android test build (Capacitor)

The APK is a thin native shell: the WebView opens the live Smart Home site (`server.url` in `apps/web/capacitor.config.json`), so cookies, auth, SSE and security policy are exactly the same as in the browser. No token is stored in the app, nothing is bundled that could leak. Web changes reach the phone with every Railway deploy; the APK only needs reinstalling when the shell changes (version, icon, native plugins).

## Install
1. Download `smart-home-<version>.apk` to the phone.
2. Allow "Install unknown apps" for the app you opened it from (Chrome/Files).
3. Open the file, Install, Open. Sign in with your account.
Updates: install a newer APK over the old one (same signature, data and session are kept).

## Build (maintainers)
`pnpm --filter @smart-home/web build && cd apps/web && npx cap sync android && cd android && ./gradlew assembleDebug`
Needs JDK 21, Android SDK platform 35+/build-tools, Node 24 for the Capacitor CLI. Output: `apps/web/android/app/build/outputs/apk/debug/app-debug.apk` (debug-signed, not for Google Play).

## Change the server
Edit `server.url` (for example when the Railway domain changes) and rebuild.

## RC2: window insets, Back, authentication

- **Insets.** `targetSdk` 37 draws the WebView edge-to-edge. Capacitor 9 `SystemBars` runs with `insetsHandling: "css"` (capacitor.config.json) and injects `--safe-area-inset-*`; the web app reads them through `--sat` / `--sab` (fallback `env(safe-area-inset-*)`) and pads once, in `.banners` (top) and `.tabbar` / `.sheet` (bottom). The status-bar icon colour follows the app theme (`SystemBars.setStyle`).
- **Back.** One handler (`useAndroidBack`, `@capacitor/app` 9.0.2): top sheet/dialog, then history, then the logical parent route, then `App.exitApp()` at the root. Unsaved-changes confirmation is the normal route blocker. In a browser nothing is registered.
- **Sign-in.** The API refuses every anonymous request except `/api/health` and `/api/auth/*`; the app shows only the login screen until `/api/auth/session` confirms a user, and drops its offline copy on logout, on a 401 and for a different user. A cold start without the server shows a retry screen, never cached data.
- **Not verifiable without a device:** real WebView inset values, the system Back gesture, keyboard resize, autofill. Browser checks (`scripts/android-check.mjs`) emulate the injected variables and fire the same handler through the `sh:back` DOM event.
- Build needs Node 24 for the Capacitor CLI: `npx -y node@24 ./node_modules/@capacitor/cli/bin/capacitor sync android` and `ANDROID_HOME=/home/user/android-sdk`.
