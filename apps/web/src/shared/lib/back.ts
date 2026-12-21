/**
 * One Android Back handler for the whole app (registered once, see useAndroidBack).
 * Order: topmost sheet/dialog -> previous screen -> logical parent -> let Android leave the app.
 */
const layers: (() => void)[] = [];

/** A sheet or dialog registers while open; Back closes the most recent one first. */
export function pushBackLayer(close: () => void) {
  layers.push(close);
  return () => { const i = layers.lastIndexOf(close); if (i >= 0) layers.splice(i, 1); };
}

/** '/settings/members/42/edit' -> '/settings/members/42'; top level screens fall back to '/'. */
export function parentPath(pathname: string) {
  const cut = pathname.replace(/\/+$/, '').split('/').slice(0, -1).join('/');
  return cut === '' ? '/' : cut;
}

export type BackResult = 'layer' | 'history' | 'parent' | 'exit';

export function handleBack(nav: { back: () => void; replace: (to: string) => void }, pathname: string, historyIdx: number): BackResult {
  const top = layers[layers.length - 1];
  if (top) { top(); return 'layer'; }
  if (historyIdx > 0) { nav.back(); return 'history'; }
  if (pathname !== '/' && pathname !== '/login') { nav.replace(parentPath(pathname)); return 'parent'; }
  return 'exit';
}
