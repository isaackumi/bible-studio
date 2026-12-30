import { describe, expect, it } from "vitest";
import { findSongRequest, librarySongForMatch, parseSongMatches, parseSongSuggestions, songSelectUrl, suggestSongsRequest, type SongMatch } from "./songs";
import { emptyAiSettings } from "./summarize";

const settings = { ...emptyAiSettings(), key: "k" };

describe("songs with the church's own AI", () => {
  it("asks for overviews and reads at most five distinct matches", () => {
    const request = findSongRequest(settings, "a song about the harbor");
    expect(JSON.parse(request.body).messages[0].content).toContain("harbor");
    expect(request.body).toContain("overview");
    const answer = JSON.stringify({ songs: [
      { title: "Harbor Lights", authors: "Test Writer", year: 2009, ccli: "12345", overview: "A song about finding direction." },
      { title: "Harbor Lights", ccli: 12345 },
      { title: "" },
      ...Array.from({ length: 5 }, (_, i) => ({ title: `Song ${i + 1}` })),
    ] });
    const songs = parseSongMatches(`\`\`\`json\n${answer}\n\`\`\``);
    expect(songs.map((song) => song.title)).toEqual(["Harbor Lights", "Song 1", "Song 2", "Song 3", "Song 4"]);
    expect(songs[0]).toMatchObject({ ccli: "12345", year: 2009, overview: "A song about finding direction." });
    expect(parseSongMatches('{"songs":[]}')).toEqual([]);
    expect(() => parseSongMatches("no idea")).toThrow();
  });

  it("selects the saved version by CCLI number or unambiguous credit", () => {
    const title = "Harbor Lights";
    const first = { id: "first", title, author: "Writer One", ccli: "123", sections: [] };
    const second = { id: "second", title, author: "Writer Two", ccli: "456", sections: [] };
    const saved = [first, second];
    const match: SongMatch = { title, authors: "", ccli: "", year: 0, copyright: "", overview: "" };
    expect(librarySongForMatch(saved, { ...match, ccli: "456" })).toBe(second);
    expect(librarySongForMatch(saved, { ...match, title: "Hárbor lights!", authors: "Writer One" })).toBe(first);
    expect(librarySongForMatch(saved, { ...match, ccli: "789", authors: "Writer One" })).toBeUndefined();
    expect(librarySongForMatch(saved, match)).toBeUndefined();
  });

  it("numbers the library for suggestions and keeps only real picks", () => {
    const request = suggestSongsRequest(settings, { title: "Grace", notes: "Ephesians 2:8", songs: [{ title: "Amazing Grace", author: "John Newton" }, { title: "Way Maker", author: "" }] });
    expect(JSON.parse(request.body).messages[0].content).toContain("1. Amazing Grace (John Newton)\n2. Way Maker");
    const picks = parseSongSuggestions('{"library":[{"n":2,"why":"God at work"},{"n":2},{"n":9},{"n":"1","why":"grace"}],"others":[{"title":"Grace Alone","authors":"Dustin Kensrue","why":"Ephesians 2"},{"title":""}]}', 2);
    expect(picks.library).toEqual([{ index: 1, why: "God at work" }, { index: 0, why: "grace" }]);
    expect(picks.others).toEqual([{ title: "Grace Alone", authors: "Dustin Kensrue", why: "Ephesians 2" }]);
  });

  it("links to SongSelect by number, else by title", () => {
    expect(songSelectUrl({ title: "Cornerstone", ccli: "6158927" })).toBe("https://songselect.ccli.com/search/results?search=6158927");
    expect(songSelectUrl({ title: "It Is Well", ccli: "" })).toBe("https://songselect.ccli.com/search/results?search=It%20Is%20Well");
  });
});

describe("songs sent for suggestions", () => {
  it("sends the whole library when it fits, and else the songs closest to the sermon, not the first by title", async () => {
    const { songsToSuggestFrom } = await import("./songs");
    const songs = Array.from({ length: 10 }, (_, i) => ({ title: `Song ${String.fromCharCode(65 + i)}`, author: "", sections: [{ lines: [i === 9 ? "grace abounding mercy forgiveness" : "light"] }] }));
    expect(songsToSuggestFrom(songs, { title: "", notes: "" }, 20)).toHaveLength(10);
    const picked = songsToSuggestFrom(songs, { title: "Grace", notes: "mercy and forgiveness" }, 3);
    expect(picked).toHaveLength(3);
    expect(picked.map((song) => song.title)).toContain("Song J");
  });
});

