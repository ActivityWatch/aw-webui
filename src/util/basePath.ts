// The folder this page was loaded from: '' at the root of a host, '/awdash' for
// `https://example.com/awdash/`, where a reverse proxy passes the server on under a path.
// Repeated slashes are collapsed: `//name/...` would be the address of another host.
export function getBasePath(currentLocation: Pick<Location, 'pathname'>): string {
  return currentLocation.pathname.replace(/\/{2,}/g, '/').replace(/\/[^/]*$/, '');
}
