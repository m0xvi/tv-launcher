/** Only replace the built-in image; never overwrite a property's own uploaded photo. */
export function tvBackground(url: string): string {
  return url === '/backgrounds/usadba-manor.jpg' ? '/backgrounds/usadba-manor-2x.jpg' : url;
}
