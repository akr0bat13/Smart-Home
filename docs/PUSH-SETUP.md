# Android push (FCM): turning it on

Without Firebase the app works as before: in-app bell and journal, alarms and automation errors are stored. Settings → Notifications says the server is not connected; nothing claims that system push is on.

1. Firebase console → create a project (free Spark plan, Analytics off).
2. Add an Android app with package `app.smarthome.home`; download `google-services.json` and put it in `apps/web/android/app/` on the build Mac (it is gitignored, never commit it).
3. Project settings → Service accounts → Generate new private key. Put the JSON (raw or base64) into Railway variable `FCM_SERVICE_ACCOUNT` of the `app` service. Never paste it in chat or Git.
4. Rebuild the APK (`google-services.json` is picked up by the Gradle plugin automatically), install over the old one, open Settings → Notifications → "Notifications on this phone" and allow the Android permission.
5. Check delivery by hand: a test alarm or a finished washer cycle must show a notification with the app closed; a tap opens the relevant screen. Until then push is not counted as done.
