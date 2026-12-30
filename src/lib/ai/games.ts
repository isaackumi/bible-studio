import { ready, sanitizeGame, type Game } from "../domain/games";
import { chatRequest, type AiRequest, type AiSettings } from "./summarize";

// The church's AI drafts a quiz or poll from the operator's brief and selected teaching material.
// The desk opens it in the ordinary game editor for review.

export type GameSource = "sermon" | "sessions" | "reading" | "text" | "passage" | "topic";
export type GameLevel = "easy" | "mixed" | "hard";
export type GameAudience = "everyone" | "youth" | "children";

export const GAME_COUNTS = [5, 8, 10, 12, 15] as const;

export type GameDraftInput = {
  kind?: Game["kind"];
  source: GameSource;
  title: string;
  brief?: string;
  text: string;
  lessons?: { title: string; text: string }[];
  church?: string;
  event?: string;
  count: number;
  level: GameLevel;
  audience: GameAudience;
};

const QUIZ = `You write a fun, fair multiple-choice quiz for a church to play on phones, like a game show.
Rules:
- Each question has exactly 4 answers, one of them right ("correct" is its index, 0 to 3). Put the right answer in a different place each time.
- Questions at most 110 characters; answers at most 50 characters. Plain words, no emoji, no markdown.
- The wrong answers are believable, never silly or mocking.
- For Bible material, keep to what the text says; do not guess at disputed details.
Answer with JSON only: {"title": "...", "description": "...", "questions": [{"prompt": "...", "choices": ["...", "...", "...", "..."], "correct": 0}]}`;

const POLL = `You write a poll for a church to answer on phones. Use neutral, respectful questions and balanced choices. A poll has no correct answer. Keep prompts at most 110 characters and choices at most 50 characters.
Use formats requested in the brief. A choice question has 2 to 6 distinct "choices". A word cloud has "type":"words" and no choices. A rating has "type":"scale" and "scale" with "max" (5 or 10) and short "low" and "high" labels.
Answer with JSON only: {"title": "...", "description": "...", "questions": [{"prompt": "...", "choices": ["...", "..."]}, {"prompt": "...", "type": "words"}, {"prompt": "...", "type": "scale", "scale": {"max": 5, "low": "...", "high": "..."}}]}`;

const WHAT: Record<GameSource, string> = {
  sermon: "Use today's sermon, so the church can see who was listening. Cover its main points in order.",
  sessions: "Use the selected teaching sessions and highlights. Cover the key lessons taught so far across the sessions and prioritize any focus requested in the brief.",
  reading: "Use the summary of the book the church is reading. Cover its main ideas and events.",
  text: "Use this text: a summary, an article, notes, or questions someone has already written. If it already holds questions, adapt them to the chosen format.",
  passage: "Ask about this Bible passage, what happens, who is in it, and what it teaches.",
  topic: "Use the operator's brief for a church gathering.",
};

const LEVEL: Record<GameLevel, string> = {
  easy: "Make it easy: clear questions anyone who paid a little attention can answer.",
  mixed: "Start easy and get a little harder towards the end.",
  hard: "Make it a real challenge for people who know the material well.",
};

const AUDIENCE: Record<GameAudience, string> = {
  everyone: "For everyone in church, young and old.",
  youth: "For a youth group: lively, but still respectful.",
  children: "For children aged 7 to 12: short words, simple questions.",
};

const LANGUAGE: Record<"en" | "fr" | "es", string> = { en: "English", fr: "French", es: "Spanish" };

export function gameRequest(settings: AiSettings, input: GameDraftInput & { language?: "en" | "fr" | "es" }): AiRequest {
  const poll = input.kind === "poll";
  const count = Math.min(15, Math.max(poll ? 1 : 3, Math.round(input.count)));
  // Always in the church's own language, even when the material quotes another (a Twi sermon note).
  const language = `Write everything in ${LANGUAGE[input.language ?? "en"]}.`;
  const intro = [WHAT[input.source], poll ? "" : LEVEL[input.level], AUDIENCE[input.audience], language, `Write ${count} ${count === 1 ? "question" : "questions"}.`].filter(Boolean).join(" ");
  const context = [input.church && `Church: ${input.church.slice(0, 120)}`, input.event && `Event or series: ${input.event.slice(0, 120)}`, input.title && `Title: ${input.title.slice(0, 120)}`, input.brief && `Brief: ${input.brief.trim().slice(0, 2000)}`].filter(Boolean).join("\n");
  const sources = [...(input.lessons ?? []).filter((lesson) => lesson.text.trim()), ...(input.text.trim() ? [{ title: "Additional material", text: input.text }] : [])];
  const allotment = Math.floor(30_000 / Math.max(1, sources.length));
  const material = sources.map(({ title, text }) => `${title}\n${text.trim()}`.slice(0, allotment)).join("\n\n");
  const grounding = input.source === "sessions" ? "Base questions on these notes. Do not invent details about what was taught. Return fewer questions if the material is too short." : "When material is supplied, ask about what it actually says.";
  const message = [intro, grounding, context, material].filter(Boolean).join("\n\n");
  return chatRequest(settings, poll ? POLL : QUIZ, message, { maxTokens: 3500, temperature: 0.5 });
}

/** Read the draft using the operator's chosen format, keeping questions the room can run. */
export function parseGame(text: string, input: Pick<GameDraftInput, "title" | "level" | "kind"> & { count?: number }): Game {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let data: Record<string, unknown> = {};
  try {
    data = start >= 0 && end > start ? (JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }
  const kind = input.kind ?? "quiz";
  const seconds = input.level === "easy" ? 25 : input.level === "hard" ? 15 : 20;
  const questions = (Array.isArray(data.questions) ? data.questions : []).map((raw) => {
    const question = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    return { prompt: question.prompt, choices: question.choices, correct: question.correct, type: question.type, scale: question.scale, seconds, points: kind === "quiz" ? 1000 : 0 };
  });
  const game = sanitizeGame({ title: (typeof data.title === "string" && data.title.trim()) || input.title || (kind === "quiz" ? "Quiz" : "Poll"), description: data.description, kind, questions, updatedAt: new Date().toISOString() });
  const usable = game?.questions.filter((question) => ready(question, kind)).slice(0, input.count ?? 15) ?? [];
  if (!game || !usable.length) throw new Error("The AI answer was not in the expected shape. Try again.");
  return { ...game, questions: usable };
}
