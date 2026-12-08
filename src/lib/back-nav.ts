/**
 * Back button target: the previous in-app screen when there is one, else
 * `fallback` (opened from a notification, an email link or a fresh tab).
 * In-app moves are client-side, so the referrer can't tell; the app-wide
 * tray reports each screen it sees through notePath().
 */
let paths = 0;
let last: string | null = null;

export function notePath(pathname: string) {
  if (pathname === last) return;
  last = pathname;
  paths++;
}

export function hasInAppHistory(): boolean {
  return paths > 1;
}

export function goBack(router: { back(): void; push(href: string): void }, fallback = "/dashboard") {
  if (hasInAppHistory()) router.back();
  else router.push(fallback);
}

/** Tests only. */
export function _resetBackNav() {
  paths = 0;
  last = null;
}
