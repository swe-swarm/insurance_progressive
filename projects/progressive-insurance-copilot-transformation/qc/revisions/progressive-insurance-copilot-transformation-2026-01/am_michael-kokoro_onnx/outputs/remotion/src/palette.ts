export const theme = {"name":"progressive-insurance-copilot-transformation-brand","background":"#F7F9FA","foreground":"#242424","accent":"#4F7987","fontFamily":"'96 Sans', 'Segoe UI', Arial, sans-serif","headingFont":"'96 Sans Condensed', 'Segoe UI', Arial, sans-serif","radius":10,"palette":{"primary":"#4F7987","header":"#2D2D2D","deep":"#1D1D1D","highlight":"#8FD8F2","paper":"#FFFFFF","line":"#D1D8DA","muted":"#696969","soft":"#EDF2F3","danger":"#B42318"},"source":{"kind":"site","reference":"https://www.progressive.com/","retrievedAt":"2026-11-19T22:50:30.064Z","basis":"Derived from 4 documents on www.progressive.com: primary #8FD8F2, secondary #0077B3, accent #8FD8F2, dark #2D2D2D, light #FCEFF2; fonts 96 Sans / 96 Sans Condensed. Inspired by the site; not an official brand asset."}};
// Resolved brand tokens from core brandTokens(); every scene, caption and visual reads these instead of re-deriving colors.
export const brand: {
  name: string; mode: 'light' | 'dark'; branded: boolean;
  canvas: string; text: string; accent: string; muted: string; primary: string; onPrimary: string;
  header: string; onHeader: string; headerMuted: string; deep: string; onDeep: string; highlight: string; onHighlight: string;
  paper: string; line: string; soft: string; danger: string; callout: string; calloutLine: string;
  printInk: string; printAccent: string; printHeader: string;
  bodyFont: string; headingFont: string; headingWeight: number; radius: number;
} = {"name":"progressive-insurance-copilot-transformation-brand","mode":"light","branded":true,"canvas":"#F7F9FA","text":"#242424","accent":"#4F7987","muted":"#696969","primary":"#4F7987","onPrimary":"#FFFFFF","header":"#2D2D2D","onHeader":"#FFFFFF","headerMuted":"#C4C4C4","deep":"#1D1D1D","onDeep":"#FFFFFF","highlight":"#8FD8F2","onHighlight":"#1D1D1D","paper":"#FFFFFF","line":"#D1D8DA","soft":"#EDF2F3","danger":"#B42318","callout":"#EEF9FD","calloutLine":"#598696","printInk":"#242424","printAccent":"#4F7987","printHeader":"#2D2D2D","bodyFont":"'96 Sans', 'Segoe UI', Arial, sans-serif","headingFont":"'96 Sans Condensed', 'Segoe UI', Arial, sans-serif","headingWeight":800,"radius":10};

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
