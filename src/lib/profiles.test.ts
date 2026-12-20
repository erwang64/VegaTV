import { describe, expect, it } from "vitest";
import { migrate } from "./profiles";

describe("migrate", () => {
  const xtream = { server: "http://a.tv", username: "u", password: "p" };

  it("regroupe les profils d'un même compte dans une playlist", () => {
    const library = migrate([
      { id: "1", name: "A", color: "#000", xtream },
      { id: "2", name: "B", color: "#000", xtream: { ...xtream } },
      { id: "3", name: "C", color: "#000", xtream: { ...xtream, username: "autre" } },
      { id: "4", name: "D", color: "#000" },
    ]);
    expect(library.playlists.map((p) => p.profiles.map((q) => q.name))).toEqual([["A", "B", "D"], ["C"]]);
    expect(library.activeId).toBe("1");
    expect(library.playlists[0].profiles[0]).not.toHaveProperty("xtream");
  });

  it("part de zéro sans compte enregistré", () => {
    expect(migrate([])).toEqual({ playlists: [], activeId: "" });
  });
});
