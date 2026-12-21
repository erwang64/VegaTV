import { describe, expect, it } from "vitest";
import type { Playback } from "../components/DetailModal";
import type { Item } from "./catalog";
import { record, resumePosition } from "./history";

const film: Item = { section: "vod", id: 1, title: "Film", image: "", categoryId: "", rating: 0, added: 0, ext: "mkv" };
const show: Item = { ...film, section: "series", id: 2, title: "Série" };
const movie: Playback = { kind: "movie", item: film, id: 1, ext: "mkv", title: "Film" };
const episode = (id: number): Playback => ({ kind: "series", item: show, id, ext: "mp4", title: `É${id}` });

describe("record", () => {
  it("retient la position et la place en tête", () => {
    let entries = record([], movie, 600, 6000, 1);
    entries = record(entries, episode(10), 120, 2400, 2);
    expect(entries.map((e) => e.playback.title)).toEqual(["É10", "Film"]);
    expect(resumePosition(entries, movie)).toBe(600);
  });

  it("oublie un contenu terminé", () => {
    const entries = record(record([], movie, 600, 6000), movie, 5900, 6000);
    expect(entries).toEqual([]);
  });

  it("n'enregistre pas les premières secondes, sans effacer une reprise", () => {
    expect(record([], movie, 5, 6000)).toEqual([]);
    const entries = record([], movie, 600, 6000);
    expect(resumePosition(record(entries, movie, 3, 6000), movie)).toBe(600);
  });

  it("garde un seul épisode par série et ne reprend que celui-là", () => {
    const entries = record(record([], episode(10), 300, 2400), episode(11), 200, 2400);
    expect(entries).toHaveLength(1);
    expect(resumePosition(entries, episode(11))).toBe(200);
    expect(resumePosition(entries, episode(10))).toBe(0);
  });
});
