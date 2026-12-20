import { describe, expect, it } from "vitest";
import { percent } from "./SyncProgress";

describe("percent", () => {
  it("avance avec les étapes sans dépasser la fin", () => {
    expect(percent({ done: {}, current: "vod", received: 0 })).toBe(0);
    expect(percent({ done: {}, current: "vod", received: 50, total: 100 })).toBe(25);
    expect(percent({ done: { vod: 1 }, current: "series", received: 0 })).toBe(50);
    expect(percent({ done: { vod: 1, series: 1 }, current: "live", received: 1e12 })).toBeLessThan(100);
  });
});
