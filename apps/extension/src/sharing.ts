/**
 * Firefox wants people to say yes, in its own question, before an add-on contacts anyone with something from the page:
 * the store itself, a saved product's page, or an ingredient database. Other browsers have no such question.
 */
const DATA = { data_collection: ['websiteContent', 'browsingActivity'] } as unknown as chrome.permissions.Permissions;

const asks = (): boolean =>
  typeof chrome !== 'undefined' && Boolean(chrome.permissions?.request) && Boolean((chrome.runtime.getManifest() as { browser_specific_settings?: unknown }).browser_specific_settings);

/** Call straight from a press, before anything else is waited for. Doesn't ask again what was already allowed. */
export async function askToShare(): Promise<boolean> {
  return asks() ? chrome.permissions.request(DATA).catch(() => false) : true;
}

export async function mayShare(): Promise<boolean> {
  return asks() ? chrome.permissions.contains(DATA).catch(() => false) : true;
}

/** Firefox shows the side panel page as a pop-up. It covers the browser on phones, and closes when a file is chosen. */
export const isPopup = (): boolean => typeof chrome !== 'undefined' && Boolean(chrome.tabs) && !chrome.sidePanel && window.location.pathname.endsWith('/sidepanel.html');

export function closePopup(): void {
  if (isPopup()) window.close();
}
