import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { api } from '../api/client';

/** Native Android only. The permission is asked when the owner switches notifications on, never at start-up. */
export const pushSupported = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
const KEY = 'sh.pushToken';

export type PushState = 'unsupported' | 'denied' | 'on' | 'off';
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const p = await PushNotifications.checkPermissions();
  return p.receive === 'granted' ? (localStorage.getItem(KEY) ? 'on' : 'off') : p.receive === 'denied' ? 'denied' : 'off';
}

/** Ask permission, get the FCM token, give it to the server (bound to this signed-in session). Resolves with the final state. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  let p = await PushNotifications.checkPermissions();
  if (p.receive !== 'granted') p = await PushNotifications.requestPermissions();
  if (p.receive !== 'granted') return 'denied';
  await PushNotifications.createChannel({ id: 'security', name: 'Безопасность', importance: 5, visibility: 0 }).catch(() => undefined); // visibility 0 = private: details hidden on the lock screen
  await PushNotifications.createChannel({ id: 'info', name: 'События дома', importance: 3, visibility: 0 }).catch(() => undefined);
  await new Promise<void>((done, fail) => {
    void PushNotifications.addListener('registration', (t) => { localStorage.setItem(KEY, t.value); void api.pushRegister(t.value).then(() => done(), fail); });
    void PushNotifications.addListener('registrationError', (e) => fail(new Error(e.error)));
    void PushNotifications.register();
  });
  return 'on';
}

export async function disablePush(): Promise<void> {
  const t = localStorage.getItem(KEY);
  if (t) await api.pushUnregister(t).catch(() => undefined);
  localStorage.removeItem(KEY);
  if (pushSupported()) await PushNotifications.unregister().catch(() => undefined);
}

/** A tap on a notification opens the screen it names (same-origin path only). */
export function listenPushTaps(open: (path: string) => void) {
  if (!pushSupported()) return () => undefined;
  const h = PushNotifications.addListener('pushNotificationActionPerformed', (a) => { const l = (a.notification.data as { link?: unknown } | undefined)?.link; if (typeof l === 'string' && l.startsWith('/') && !l.startsWith('//')) open(l); });
  return () => void h.then((x) => x.remove());
}
