import { describe, expect, it } from "vitest";
import { parseDetails, parseItems } from "./catalog";

describe("parseItems", () => {
  it("normalise films et séries, ignore les entrées inutilisables", () => {
    const films = parseItems("vod", [{ stream_id: "5", name: "A", rating: "7.4", container_extension: "MKV" }, { name: "x" }]);
    expect(films).toHaveLength(1);
    expect(films[0]).toMatchObject({ id: 5, rating: 7.4, ext: "mkv" });
    expect(parseItems("series", [{ series_id: 2, name: "B", cover: "c.jpg" }])[0].image).toBe("c.jpg");
    expect(parseItems("live", { erreur: true })).toEqual([]);
  });
});

describe("parseDetails", () => {
  it("trie les épisodes par saison puis numéro", () => {
    const details = parseDetails({
      info: { plot: "P", backdrop_path: ["b.jpg"], releaseDate: "2024-03-01" },
      episodes: { "2": [{ id: "9", episode_num: 1 }], "1": [{ id: 4, episode_num: 2 }, { id: 3, episode_num: 1 }] },
    });
    expect(details).toMatchObject({ plot: "P", backdrop: "b.jpg", year: "2024" });
    expect(details.episodes.map((e) => e.id)).toEqual([3, 4, 9]);
  });
  it("supporte un tableau info vide", () => {
    expect(parseDetails({ info: [] }).plot).toBe("");
  });
});
