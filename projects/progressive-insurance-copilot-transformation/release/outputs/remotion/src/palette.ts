export const theme = {"name":"progressive-02-control-room","background":"#071C33","foreground":"#F7FAFC","accent":"#8FD8F2","fontFamily":"'96 Sans', 'Segoe UI', Arial, sans-serif","headingFont":"'96 Sans Condensed', 'Segoe UI', Arial, sans-serif","radius":10,"palette":{"primary":"#0077B3","header":"#071C33","deep":"#071C33","highlight":"#8FD8F2","paper":"#0D2844","line":"#BDD8E8","muted":"#B8CCDA","soft":"#153C5C","danger":"#B42318"},"source":{"kind":"site","reference":"https://www.progressive.com/","retrievedAt":"2026-11-19T22:43:24.914Z","basis":"Authored interpretation of the verified Progressive site palette: Progressive blue #0077B3 and light blue #8FD8F2, with treatment-specific neutral backgrounds. Not an official brand kit."}};
// Resolved brand tokens from core brandTokens(); every scene, caption and visual reads these instead of re-deriving colors.
export const brand: {
  name: string; mode: 'light' | 'dark'; branded: boolean;
  canvas: string; text: string; accent: string; muted: string; primary: string; onPrimary: string;
  header: string; onHeader: string; headerMuted: string; deep: string; onDeep: string; highlight: string; onHighlight: string;
  paper: string; line: string; soft: string; danger: string; callout: string; calloutLine: string;
  printInk: string; printAccent: string; printHeader: string;
  bodyFont: string; headingFont: string; headingWeight: number; radius: number;
} = {"name":"progressive-02-control-room","mode":"dark","branded":true,"canvas":"#071C33","text":"#F7FAFC","accent":"#8FD8F2","muted":"#B8CCDA","primary":"#0077B3","onPrimary":"#FFFFFF","header":"#071C33","onHeader":"#FFFFFF","headerMuted":"#BABFC6","deep":"#071C33","onDeep":"#FFFFFF","highlight":"#8FD8F2","onHighlight":"#071C33","paper":"#0D2844","line":"#BDD8E8","soft":"#153C5C","danger":"#B42318","callout":"#1A364E","calloutLine":"#8FD8F2","printInk":"#111827","printAccent":"#4D7380","printHeader":"#071C33","bodyFont":"'96 Sans', 'Segoe UI', Arial, sans-serif","headingFont":"'96 Sans Condensed', 'Segoe UI', Arial, sans-serif","headingWeight":800,"radius":10};

export function hexToRgb(hex: string): [number, number, number] {
  const digits = hex.replace('#', '');
  const value = digits.length === 3 ? digits.split('').map((c) => c + c).join('') : digits;
  return [parseInt(value.slice(0, 2), 16) || 0, parseInt(value.slice(2, 4), 16) || 0, parseInt(value.slice(4, 6), 16) || 0];
}

export function mixHex(foreground: string, background: string, weight: number): string {
  const a = hexToRgb(foreground);
  const b = hexToRgb(background);
  return '#' + [0, 1, 2].map((i) => Math.round(a[i] * weight + b[i] * (1 - weight)).toString(16).padStart(2, '0')).join('');
}

export const alpha = (hex: string, opacity: number) => { const [r, g, b] = hexToRgb(hex); return 'rgba(' + r + ',' + g + ',' + b + ',' + opacity + ')'; };
export const dark = brand.mode === 'dark';
// Dark themes keep translucent surfaces over the animated backdrop; light brand themes use opaque paper tiles like the card system.
export const surface = dark ? alpha(brand.text, 0.07) : brand.paper;
export const line = dark ? alpha(brand.text, 0.16) : brand.line;
export const muted = dark ? alpha(brand.text, 0.72) : brand.muted;
export const panelFill = dark ? brand.canvas : brand.paper;
export const captionBackground = dark ? alpha(brand.canvas, 0.78) : alpha(brand.deep, 0.92);
export const captionInk = dark ? brand.text : brand.onDeep;
export const accentAlpha = (opacity: number) => alpha(brand.accent, opacity);
export const primaryAlpha = (opacity: number) => alpha(brand.primary, opacity);
export const primaryFont = brand.bodyFont;
export const headingFont = brand.headingFont;
export const radius = Math.round(brand.radius * 1.5);
