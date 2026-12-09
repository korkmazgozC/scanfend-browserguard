// Hosts where a Microsoft or Google sign-in page is expected (PRD F5, ADR-0020). Shared by the
// content script's checks and the service worker, which re-checks before blocking a tab.

/** Official sign-in / brand domains where a Microsoft or Google login page is expected. */
export const OFFICIAL_LOGIN_DOMAINS = [
  'microsoftonline.com',
  // National clouds and Entra External ID (customer sign-in): the genuine Microsoft page lives there too.
  'microsoftonline.us',
  'microsoftonline.cn',
  'ciamlogin.com',
  'microsoft.com',
  'live.com',
  'office.com',
  'office365.com',
  'microsoft365.com',
  'cloud.microsoft',
  'outlook.com',
  'sharepoint.com',
  'windows.net',
  'azure.com',
  'google.com',
  'google.com.tr',
  'gmail.com',
  'youtube.com',
];

export function isOfficialHost(host: string, extra: readonly string[]): boolean {
  return [...OFFICIAL_LOGIN_DOMAINS, ...extra].some((d) => host === d || host.endsWith(`.${d}`));
}
