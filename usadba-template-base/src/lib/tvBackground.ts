/** Only replace the built-in image; never overwrite a property's own uploaded photo. */
export function tvBackground(url: string): string {
  return url === '/backgrounds/usadba-manor.jpg' ? '/backgrounds/usadba-manor-2x.jpg' : url;
}

/** Prefer the enhanced built-in logo without altering any custom hotel logo. */
export function tvLogo(url: string): string {
  return url === '/logos/usadba-logo.jpg' ? '/logos/usadba-logo-clear.png' : url;
}
