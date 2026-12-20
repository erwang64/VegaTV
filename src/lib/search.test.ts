import { describe, expect, it } from "vitest";
import { filterByQuery } from "./search";

describe("filterByQuery", () => {
  const items = [{ name: "FR | Séries Netflix" }, { name: "FR | Sport" }, { name: "UK | Sport" }];
  const names = (query: string) => filterByQuery(items, query, (i) => i.name).map((i) => i.name);

  it("ignore accents, casse et ordre des mots", () => {
    expect(names("netflix series")).toEqual(["FR | Séries Netflix"]);
    expect(names("SPORT fr")).toEqual(["FR | Sport"]);
  });
  it("garde tout si la saisie est vide", () => {
    expect(names("  ")).toHaveLength(3);
  });
});
