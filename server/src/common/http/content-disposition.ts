// RFC 6266 / RFC 5987 Content-Disposition for downloads. Node rejects header values containing
// characters outside Latin-1 (a Hindi or Chinese file name made the old `filename="${name}"`
// headers throw → 500). This sends:
//   filename="<ASCII fallback>"            — for old clients; non-ASCII, quotes, backslashes and
//                                            control characters become "_"
//   filename*=UTF-8''<percent-encoded name> — the exact original name, which browsers prefer.
export function contentDisposition(type: 'inline' | 'attachment', fileName: string): string {
  const fallback =
    fileName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '') // strip combining accents so "é" falls back to "e"
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_')
      .trim() || 'download';
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
