const sessionHash = /^#live=([a-f0-9]{32})$/;

export function readLiveToken(hash: string): string | undefined {
  return sessionHash.exec(hash)?.[1];
}

export function parseLiveLink(value: string): URL | undefined {
  try {
    const address = value.trim();
    const shorthand = !address.includes('://');
    const url = new URL(shorthand ? 'http://' + address : address);
    if (url.protocol !== 'http:' || url.username || url.password || url.search ||
        !['/', '/index.html'].includes(url.pathname) || (url.hash && !readLiveToken(url.hash))) return;
    if (!isLocalAddress(url.hostname)) return;
    if (shorthand && !url.port) url.port = '8765';
    return url;
  } catch {
    return;
  }
}

function isLocalAddress(host: string): boolean {
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(host)) return true;
  const segments = host.split('.');
  if (segments.length !== 4 || segments.some(segment => !/^\d+$/.test(segment) || Number(segment) > 255)) return false;
  const [a, b] = segments.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 169 && b === 254) || a === 127;
}
