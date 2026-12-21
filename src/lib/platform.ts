/** Plateforme d'exécution, pour adapter les contrôles et la mise à jour. */
export type Platform = "desktop" | "mobile" | "tv";

const agent = navigator.userAgent;

export const isAndroid = /Android/i.test(agent);

/** Android TV, Google TV, Fire TV : pas d'écran tactile, une télécommande. */
export const isTV = isAndroid && (navigator.maxTouchPoints === 0 || /\b(TV|AFT\w*|BRAVIA|SMART-TV)\b/i.test(agent));

export const platform: Platform = isTV ? "tv" : isAndroid ? "mobile" : "desktop";
