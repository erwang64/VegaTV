/** Minuscules sans accents, pour comparer. */
export const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const cache = new WeakMap<object, string>();

/** Garde les éléments dont le libellé contient tous les mots saisis, dans n'importe quel ordre. */
export function filterByQuery<T extends object>(items: T[], query: string, label: (item: T) => string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((item) => {
    let text = cache.get(item);
    // Normaliser des centaines de milliers de titres à chaque frappe serait trop lent.
    if (text === undefined) cache.set(item, (text = plain(label(item))));
    return words.every((word) => text.includes(word));
  });
}
