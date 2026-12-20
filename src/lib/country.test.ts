import { describe, expect, it } from "vitest";
import type { Item } from "./catalog";
import { categoryTag, deviceCountry, localize } from "./country";

describe("categoryTag", () => {
  it("lit les formats des fournisseurs", () => {
    expect(categoryTag("FR - ACTION")).toBe("FR");
    expect(categoryTag("FR| SPORT HD/4K")).toBe("FR");
    expect(categoryTag("FRANCE NETFLIX")).toBe("FR");
    expect(categoryTag("BELGIUM SERIES (FR)")).toBe("BE");
    expect(categoryTag("NETFLIX MOVIES")).toBe("");
    expect(categoryTag("4K| RELAX")).toBe("");
  });
});

describe("localize", () => {
  const item = (id: number, categoryId: string): Item => ({
    section: "vod", id, categoryId, title: `${id}`, image: "", rating: 0, added: 0, ext: "mp4",
  });
  const catalog = {
    categories: [
      { id: "en", name: "EN - ACTION" },
      { id: "fr", name: "FR - ACTION" },
      { id: "be", name: "BE - FILMS" },
    ],
    items: [item(1, "en"), item(2, "fr"), item(3, "be")],
  };

  it("met le pays en premier sans rien retirer", () => {
    const result = localize(catalog, "BE");
    expect(result.categories.map((c) => c.id)).toEqual(["be", "fr", "en"]);
    expect(result.local.map((i) => i.id)).toEqual([2, 3]);
    expect(result.items.map((i) => i.id)).toEqual([2, 3, 1]);
  });

  it("garde tout quand le pays est absent ou non choisi", () => {
    expect(localize(catalog, "PL").local).toHaveLength(3);
    expect(localize(catalog, "").categories.map((c) => c.id)).toEqual(["en", "fr", "be"]);
  });
});

describe("deviceCountry", () => {
  it("prend la région de la langue", () => {
    expect(deviceCountry(["fr", "fr-BE"])).toBe("BE");
    expect(deviceCountry(["ja-JP"])).toBe("");
  });
});
