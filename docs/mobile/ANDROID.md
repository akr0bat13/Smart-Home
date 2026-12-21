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
