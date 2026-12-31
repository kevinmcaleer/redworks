/** Load the app afresh at an address, dropping everything held in memory. */
export function loadPage(path: string): void {
  window.location.assign(path);
}
