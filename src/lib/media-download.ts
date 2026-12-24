// R13 — make "download product media" actually download.
// Browsers ignore the `download` attribute on cross-origin URLs (Cloudinary),
// so the old code just opened N new tabs (popup-blocked after the first).
// Cloudinary's `fl_attachment` delivery flag forces Content-Disposition:
// attachment, which downloads regardless of origin.
export function toDownloadUrl(url: string, filename: string): string | null {
  if (!url || !/^https:\/\//i.test(url)) return null;
  const safe = filename.replace(/[^\w؀-ۿ.-]+/g, '_').replace(/\.[^.]+$/, '');
  const marker = '/upload/';
  const i = url.indexOf(marker);
  if (!/^https:\/\/res\.cloudinary\.com\//i.test(url) || i < 0) return url;
  const flag = safe ? `fl_attachment:${encodeURIComponent(safe)}` : 'fl_attachment';
  const rest = url.slice(i + marker.length);
  if (rest.startsWith('fl_attachment')) return url;
  return `${url.slice(0, i + marker.length)}${flag}/${rest}`;
}
