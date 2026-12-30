import { describe, expect, it } from "vitest";
import { gameRequest, parseGame } from "./games";
import { emptyAiSettings } from "./summarize";

describe("AI quiz maker", () => {
  it("asks for the right number of questions for the source, level and audience", () => {
    const body = JSON.parse(gameRequest({ ...emptyAiSettings(), key: "k" }, { source: "sermon", title: "Saved by grace", text: "Ephesians 2", count: 30, level: "easy", audience: "children" }).body);
    const message = body.messages[0].content as string;
    expect(message).toContain("who was listening");
    expect(message).toContain("Write 15 questions");
    expect(message).toContain("children aged 7 to 12");
    expect(message).toContain("Write everything in English.");
  });

  it("makes a quiz from any pasted text, questions included", () => {
    const body = JSON.parse(gameRequest({ ...emptyAiSettings(), key: "k" }, { source: "text", title: "Recap", text: "1. Who led Israel out of Egypt?", count: 5, level: "mixed", audience: "everyone" }).body);
    expect(body.messages[0].content).toContain("questions someone has already written");
  });

  it("reads the quiz as a game, timed by level, dropping unusable questions", () => {
    const game = parseGame('```json\n{"title":"Grace quiz","questions":[{"prompt":"By what are we saved?","choices":["Grace","Works","Luck","Law"],"correct":0},{"prompt":"","choices":["a"]},{"prompt":"Which letter?","choices":["Romans","Ephesians","James","Jude"],"correct":1}]}\n```', { title: "", level: "hard" });
    expect(game.title).toBe("Grace quiz");
    expect(game.questions).toHaveLength(2);
    expect(game.questions[1]).toMatchObject({ correct: 1, seconds: 15, points: 1000 });
    expect(() => parseGame("sorry", { title: "", level: "easy" })).toThrow();
  });

  it("uses the operator's brief and multiple teaching sessions for a camp poll", () => {
    const reply = gameRequest({ ...emptyAiSettings(), key: "k" }, {
      kind: "poll", source: "sessions", title: "", church: "Sample Church", event: "Camp meeting",
      count: 1, level: "mixed", audience: "youth", brief: "Ask for a word cloud about putting the lessons into practice.",
      lessons: [{ title: "Opening session", text: "Listening with care" }, { title: "Second session", text: "Following through on commitments" }], text: "The closing prayer focused on patience.",
    });
    const request = JSON.parse(reply.body);
    expect(request.system).toContain("A poll has no correct answer");
    const message = request.messages[0].content;
    for (const phrase of ["Write 1 question.", "Sample Church", "Camp meeting", "word cloud", "Listening with care", "Following through on commitments", "patience"]) {
      expect(message).toContain(phrase);
    }
  });

  it("opens multiple-choice, word-cloud and rating polls without scores or correct answers", () => {
    const game = parseGame(JSON.stringify({
      title: "Camp recap",
      questions: [
        { prompt: "Which workshop would you revisit?", choices: ["Listening", "Service"], correct: 1 },
        { prompt: "What word will you take home?", type: "words" },
        { prompt: "How ready are you to try this?", type: "scale", scale: { max: 5, low: "Unsure", high: "Ready" } },
        { prompt: "Incomplete choice question", choices: ["Only option"] },
      ],
    }), { title: "", kind: "poll", level: "mixed", count: 3 });
    expect(game.kind).toBe("poll");
    expect(game.questions).toHaveLength(3);
    expect(game.questions.every((question) => question.correct === null && question.points === 0)).toBe(true);
    expect(game.questions[1]).toMatchObject({ type: "words", choices: [] });
    expect(game.questions[2]).toMatchObject({ type: "scale", choices: ["1", "2", "3", "4", "5"], scale: { low: "Unsure", high: "Ready" } });
  });
});
