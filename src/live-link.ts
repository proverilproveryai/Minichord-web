const sessionHash = /^#live=([a-f0-9]{32})$/;

export function readLiveToken(hash: string): string | undefined {
  return sessionHash.exec(hash)?.[1];
}

export function parseLiveLink(value: string, origin?: string): URL | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' || url.username || url.password || url.search ||
        !['/', '/index.html'].includes(url.pathname) || !readLiveToken(url.hash)) return;
    if (origin ? url.origin !== origin : !isLocalAddress(url.hostname)) return;
    return url;
  } catch {
    return;
  }
}

function isLocalAddress(host: string): boolean {
  const segments = host.split('.');
  if (segments.length !== 4 || segments.some(segment => !/^\d+$/.test(segment) || Number(segment) > 255)) return false;
  const [a, b] = segments.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 169 && b === 254) || a === 127;
}
