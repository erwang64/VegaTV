/**
 * Navigation à la télécommande (Android TV) : les flèches déplacent le focus vers l'élément
 * le plus proche dans la direction choisie, OK l'active. Les champs de texte gardent leurs flèches.
 */

type Direction = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

function visible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const style = getComputedStyle(element);
  return style.visibility !== "hidden" && style.opacity !== "0";
}

/** Une fenêtre ouverte (lecteur, fiche, menu) limite la navigation à son contenu. */
function scope(): ParentNode {
  const layers = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [data-focus-scope]')].filter(visible);
  return layers[layers.length - 1] ?? document;
}

function candidates(from: Element | null): HTMLElement[] {
  return [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e !== from && visible(e));
}

/** Distance pondérée : on privilégie l'alignement sur l'axe de déplacement. */
function score(from: DOMRect, to: DOMRect, direction: Direction): number {
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  const tx = to.left + to.width / 2;
  const ty = to.top + to.height / 2;
  const horizontal = direction === "ArrowLeft" || direction === "ArrowRight";
  const forward =
    direction === "ArrowRight" ? to.left - from.right + 1 : direction === "ArrowLeft" ? from.left - to.right + 1 : direction === "ArrowDown" ? to.top - from.bottom + 1 : from.top - to.bottom + 1;
  // Tolère un léger chevauchement (cartes agrandies au survol).
  if (forward < -Math.min(from.width, from.height) * 0.3) return Infinity;
  const main = Math.max(0, horizontal ? Math.abs(tx - fx) : Math.abs(ty - fy));
  const cross = horizontal ? Math.abs(ty - fy) : Math.abs(tx - fx);
  return main + cross * 3;
}

export function moveFocus(direction: Direction): boolean {
  const current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const options = candidates(current);
  if (!current) {
    options[0]?.focus();
    return !!options[0];
  }
  const from = current.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const option of options) {
    const value = score(from, option.getBoundingClientRect(), direction);
    if (value < bestScore) {
      bestScore = value;
      best = option;
    }
  }
  if (!best) return false;
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  return true;
}

const TEXT_INPUT = /^(text|search|password|email|url|number|tel)$/;

export function enableSpatialNavigation() {
  window.addEventListener(
    "keydown",
    (event) => {
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key) || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      // Dans un champ texte, gauche et droite déplacent le curseur.
      if (target instanceof HTMLInputElement && TEXT_INPUT.test(target.type) && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return;
      // Une liste qui gère elle-même ses flèches (choix de catégorie).
      if (target.closest("[data-own-arrows]")) return;
      // Le lecteur vidéo garde ses flèches (avance et volume) tant qu'il a le focus.
      if (target instanceof HTMLVideoElement) return;
      if (moveFocus(event.key as Direction)) event.preventDefault();
    },
    { capture: true },
  );
}
