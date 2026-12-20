import { describe, expect, it } from "vitest";
import { apiUrl, normalizeServer, parseAccount, parsePlaylistUrl } from "./xtream";

describe("normalizeServer", () => {
  it("ajoute http et retire le slash final", () => {
    expect(normalizeServer(" exemple.tv:8080/ ")).toBe("http://exemple.tv:8080");
  });
  it("conserve https et retire le script PHP", () => {
    expect(normalizeServer("https://exemple.tv/iptv/player_api.php?x=1")).toBe("https://exemple.tv/iptv");
  });
});

describe("parsePlaylistUrl", () => {
  it("extrait les identifiants d'un lien get.php", () => {
    expect(parsePlaylistUrl("http://exemple.tv:80/get.php?username=bob&password=p%26w&type=m3u")).toEqual({
      server: "http://exemple.tv",
      username: "bob",
      password: "p&w",
    });
  });
  it("ignore une simple adresse", () => {
    expect(parsePlaylistUrl("http://exemple.tv")).toBeNull();
    expect(parsePlaylistUrl("exemple")).toBeNull();
  });
});

describe("apiUrl", () => {
  it("encode les identifiants", () => {
    expect(apiUrl({ server: "exemple.tv", username: "a b", password: "c&d" }, "get_live_categories")).toBe(
      "http://exemple.tv/player_api.php?username=a+b&password=c%26d&action=get_live_categories",
    );
  });
});

describe("parseAccount", () => {
  it("accepte un compte actif", () => {
    const account = parseAccount({ user_info: { auth: 1, status: "Active", exp_date: "1800000000" } });
    expect(account.expiresAt?.getTime()).toBe(1_800_000_000_000);
  });
  it("gère l'absence d'expiration", () => {
    expect(parseAccount({ user_info: { auth: "1", status: "Active", exp_date: null } }).expiresAt).toBeNull();
  });
  it("refuse un mauvais mot de passe ou un compte expiré", () => {
    expect(() => parseAccount({ user_info: { auth: 0 } })).toThrow("incorrect");
    expect(() => parseAccount({ user_info: { auth: 1, status: "Expired" } })).toThrow("Expired");
  });
});
