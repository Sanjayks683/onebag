/**
 * Firefox wants people to say yes, in its own question, before an add-on contacts anyone with something from the page:
 * the store itself, a saved product's page, or an ingredient database. Other browsers have no such question.
 */
const DATA = { data_collection: ['websiteContent', 'browsingActivity'] } as unknown as chrome.permissions.Permissions;
const HOST_ORIGINS: chrome.permissions.Permissions = { origins: ['<all_urls>'] };

export const isFirefox = (): boolean =>
  typeof chrome !== 'undefined' &&
  Boolean((chrome.runtime?.getManifest?.() as { browser_specific_settings?: unknown } | undefined)?.browser_specific_settings);

const asks = (): boolean =>
  typeof chrome !== 'undefined' && Boolean(chrome.permissions?.request) && isFirefox();

/** Call straight from a press, before anything else is waited for. Doesn't ask again what was already allowed. */
export async function askToShare(): Promise<boolean> {
  return asks() ? chrome.permissions.request(DATA).catch(() => false) : true;
}

export async function mayShare(): Promise<boolean> {
  return asks() ? chrome.permissions.contains(DATA).catch(() => false) : true;
}

/**
 * On Firefox MV3 (AMO installs), `<all_urls>` host permission can be revoked or left ungranted by the user.
 * Falls back to `true` outside Firefox extension contexts or when the permissions API is unavailable.
 */
export async function hasHostAccess(): Promise<boolean> {
  if (!isFirefox() || typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  return chrome.permissions.contains(HOST_ORIGINS).catch(() => true);
}

/** Request `<all_urls>` host permission on Firefox MV3 (must be called directly from a user gesture). */
export async function requestHostAccess(): Promise<boolean> {
  if (!isFirefox() || typeof chrome === 'undefined' || !chrome.permissions?.request) return true;
  return chrome.permissions.request(HOST_ORIGINS).catch(() => false);
}

/** Firefox shows the side panel page as a pop-up. It covers the browser on phones, and closes when a file is chosen. */
export const isPopup = (): boolean => typeof chrome !== 'undefined' && Boolean(chrome.tabs) && !chrome.sidePanel && window.location.pathname.endsWith('/sidepanel.html');

export function closePopup(): void {
  if (isPopup()) window.close();
}
