export const posterApplication = 'https://docs.google.com/forms/d/e/1FAIpQLSeJVliFE2xcRpSnKnXS40M1GmRXjINmMyH4Bbh6PAPKOva6xg/viewform';
export const venueService = 'https://ntutsc.pse.is/venuebysc?openExternalBrowser=1';

export function publicHttps(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
