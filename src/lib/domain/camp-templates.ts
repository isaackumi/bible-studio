import dawn from "./camp-art/lakeshore-dawn.webp?inline";
import campfire from "./camp-art/campfire.webp?inline";
import { setCompositionBackground } from "./composition";
import { Build, SANS, SERIF, solid, type PageTemplate } from "./page-templates";
import { msg } from "../i18n/core";

const PINE = "#102c29";
const INK = "#172f2b";
const PAPER = "#f5ecda";
const WHITE = "#fff6e5";
const GOLD = "#f4c589";
const CLAY = "#833a26";
const MOSS = "#dce8ba";

const title = { fontFamily: SERIF, size: 155, color: WHITE, align: "left", vertical: "middle" } as const;
const label = { fontFamily: SANS, size: 42, bold: true, uppercase: true, color: GOLD, align: "left", vertical: "middle" } as const;
const body = { fontFamily: SANS, size: 58, color: WHITE, align: "left", vertical: "middle" } as const;

function photo(name: string, aspect: number, imageUrl: string, tint: string) {
  // Carry the artwork with the page, including when it is saved or shown on a Wi-Fi screen.
  const b = new Build(name, aspect, solid(tint));
  b.page = setCompositionBackground(b.page, {
    type: "image", color: tint, to: tint, angle: 0, assetId: "", imageUrl,
    overlay: tint, overlayOpacity: b.portrait ? 0.32 : 0.12,
  });
  return b;
}

export const CAMP_TEMPLATES: PageTemplate[] = [
  {
    id: "camp-welcome",
    name: msg("Camp welcome"),
    category: "Camp",
    build: (aspect) => {
      const b = photo("Camp welcome", aspect, dawn, "#071e24");
      const width = b.portrait ? 84 : 66;
      return b
        .shape("line", solid(GOLD), { x: 8, y: 21, w: 9, h: 0.45 })
        .text("Greeting", "Welcome to", { x: 8, y: 24, w: width, h: 8 }, label)
        .text("Camp name", "Camp", { x: 8, y: 32, w: width, h: 28 }, { ...title, size: 228 })
        .text("Subtitle", "A weekend of worship, friendship and faith", { x: 8, y: 63, w: b.portrait ? 84 : 51, h: 12 }, body)
        .page;
    },
  },
  {
    id: "camp-check-in",
    name: msg("Camp check-in"),
    category: "Camp",
    build: (aspect) => {
      const b = new Build("Camp check-in", aspect, solid(PINE));
      const stacked = b.portrait || b.square;
      const card = stacked ? { x: 8, y: 39, w: 84, h: 49 } : { x: 53, y: 16, w: 39, h: 68 };
      return b
        .icon("map-pin", { x: 8, y: stacked ? 9 : 29, w: stacked ? 9 : 4, h: 7 }, GOLD)
        .text("Title", "Check in", { x: 8, y: stacked ? 17 : 40, w: stacked ? 84 : 42, h: 17 }, title)
        .shape("rect", solid(PAPER), card, { radius: "7" })
        .text("First step", "Pick up your badge", { x: card.x + 4, y: card.y + card.h * 0.17, w: card.w - 8, h: card.h * 0.25 }, { ...body, bold: true, color: INK })
        .shape("line", solid("#bda687"), { x: card.x + 4, y: card.y + card.h / 2, w: card.w - 8, h: 0.3 })
        .text("Second step", "Meet your group leader", { x: card.x + 4, y: card.y + card.h * 0.58, w: card.w - 8, h: card.h * 0.25 }, { ...body, bold: true, color: INK })
        .page;
    },
  },
  {
    id: "camp-schedule",
    name: msg("Camp schedule"),
    category: "Camp",
    build: (aspect) => {
      const b = new Build("Camp schedule", aspect, solid(PAPER));
      const stacked = b.portrait || b.square;
      const left = stacked ? 8 : 46;
      const top = stacked ? 34 : 18;
      const timeWidth = stacked ? 31 : 19;
      b.text("Title", "Today's\nschedule", { x: 8, y: stacked ? 8 : 31, w: stacked ? 84 : 36, h: stacked ? 21 : 33 }, { ...title, size: 141, color: INK });
      const rows = [
        { time: "8:00 AM", activity: "Morning prayer" },
        { time: "10:00 AM", activity: "Main session" },
        { time: "2:00 PM", activity: "Group activities" },
        { time: "7:00 PM", activity: "Evening worship" },
      ];
      rows.forEach(({ time, activity }, index) => {
        const y = top + index * (stacked ? 14 : 16);
        b.shape("line", solid("#bda687"), { x: left, y, w: 92 - left, h: 0.3 })
          .text("Time", time, { x: left, y: y + 2, w: timeWidth, h: 10 }, { ...label, size: 48, color: CLAY })
          .text("Activity", activity, { x: left + timeWidth, y: y + 2, w: 92 - left - timeWidth, h: 10 }, { ...body, size: 58, color: INK });
      });
      return b.page;
    },
  },
  {
    id: "camp-session",
    name: msg("Camp session"),
    category: "Camp",
    build: (aspect) => {
      const b = new Build("Camp session", aspect, solid(CLAY));
      const width = b.portrait ? 82 : 74;
      return b
        .shape("rect", solid("#ffffff00"), { x: 6, y: 8, w: 88, h: 84 }, { radius: "0", stroke: GOLD, strokeWidth: "2" })
        .text("Session", "Main session", { x: 9, y: 19, w: 82, h: 7 }, { ...label, align: "center" })
        .text("Title", "Rooted in Christ", { x: (100 - width) / 2, y: 29, w: width, h: 37 }, { ...title, align: "center" })
        .text("Scripture reference", "Colossians 2:6–7", { x: 9, y: 72, w: 82, h: 8 }, { ...body, color: GOLD, align: "center" })
        .page;
    },
  },
  {
    id: "camp-worship",
    name: msg("Camp worship"),
    category: "Camp",
    build: (aspect) => {
      const b = photo("Camp worship", aspect, campfire, "#101a25");
      return b
        .icon("flame", { x: 8, y: 16, w: b.portrait ? 10 : 4, h: 8 }, GOLD)
        .text("Title", "Evening\nworship", { x: 8, y: 26, w: b.portrait ? 84 : 58, h: 42 }, { ...title, size: 188 })
        .text("Invitation", "Join us as we sing and pray", { x: 8, y: 72, w: b.portrait ? 84 : 51, h: 10 }, body)
        .page;
    },
  },
  {
    id: "camp-prayer",
    name: msg("Camp prayer"),
    category: "Camp",
    build: (aspect) => {
      const b = new Build("Camp prayer", aspect, solid("#1c2938"));
      return b
        .text("Moment", "A moment of prayer", { x: 10, y: 19, w: 80, h: 8 }, { ...label, align: "center" })
        .text("Verse", "“Be still, and know\nthat I am God.”", { x: 10, y: 31, w: 80, h: 36 }, { ...title, size: 142, italic: true, align: "center" })
        .shape("line", solid(GOLD), { x: 45, y: 71, w: 10, h: 0.4 })
        .text("Reference", "Psalm 46:10", { x: 14, y: 75, w: 72, h: 7 }, { ...label, align: "center" })
        .page;
    },
  },
  {
    id: "camp-activities",
    name: msg("Camp activities"),
    category: "Camp",
    build: (aspect) => {
      const b = new Build("Camp activities", aspect, solid(MOSS));
      const stacked = b.portrait || b.square;
      return b
        .shape("rect", solid(PINE), stacked ? { x: 7, y: 8, w: 86, h: 22 } : { x: 7, y: 11, w: 24, h: 78 }, { radius: "7" })
        .icon("mountain", stacked ? { x: 39, y: 12, w: 22, h: 15 } : { x: 11, y: 31, w: 16, h: 38 }, MOSS)
        .text("Activity type", "Group activities", { x: stacked ? 8 : 39, y: stacked ? 36 : 26, w: stacked ? 84 : 53, h: 8 }, { ...label, color: "#38533c" })
        .text("Title", "Team challenge", { x: stacked ? 8 : 39, y: stacked ? 44 : 35, w: stacked ? 84 : 53, h: 25 }, { ...title, size: 145, color: INK })
        .text("Meeting point", "Meet your group leader outside the main hall", { x: stacked ? 8 : 39, y: 67, w: stacked ? 84 : 53, h: 15 }, { ...body, color: INK })
        .page;
    },
  },
  {
    id: "camp-announcements",
    name: msg("Camp announcements"),
    category: "Camp",
    build: (aspect) => {
      const b = new Build("Camp announcements", aspect, solid(PINE));
      const stacked = b.portrait || b.square;
      const card = stacked ? { x: 8, y: 33, w: 84, h: 52 } : { x: 42, y: 17, w: 50, h: 66 };
      return b
        .text("Label", "Camp notices", { x: 8, y: stacked ? 9 : 25, w: stacked ? 84 : 31, h: 8 }, label)
        .text("Title", "Up next", { x: 8, y: stacked ? 16 : 34, w: stacked ? 84 : 31, h: stacked ? 15 : 22 }, { ...title, size: 145 })
        .shape("rect", solid(GOLD), card, { radius: "7" })
        .text("Event", "Small groups", { x: card.x + 4, y: card.y + card.h * 0.13, w: card.w - 8, h: card.h * 0.37 }, { ...title, size: 114, color: INK })
        .text("Time and venue", "After this session · Main hall", { x: card.x + 4, y: card.y + card.h * 0.56, w: card.w - 8, h: card.h * 0.25 }, { ...body, color: INK, size: 52 })
        .page;
    },
  },
  {
    id: "camp-closing",
    name: msg("Camp closing"),
    category: "Camp",
    build: (aspect) => {
      const b = photo("Camp closing", aspect, dawn, "#071e24");
      const width = b.portrait ? 84 : 60;
      return b
        .text("Greeting", "Thank you for being here", { x: 8, y: 26, w: width, h: 8 }, label)
        .text("Title", "Go in peace", { x: 8, y: 35, w: width, h: 27 }, { ...title, size: 182 })
        .shape("line", solid(GOLD), { x: 8, y: 65, w: 10, h: 0.45 })
        .text("Farewell", "Safe travels home", { x: 8, y: 69, w: width, h: 9 }, body)
        .page;
    },
  },
];
