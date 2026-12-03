/**
 * The Progress screen (progress.js) with twelve weeks of training, and the
 * ab section on the Log screen (abs.js). Run with: npm test
 */
import { test } from "@playwright/test";
import { check, URL_, SCREENS } from "./support/harness.js";
import { makeDb, install, installMaps, sessionScript, ME } from "./support/supabase.js";
import { addHistory } from "./support/history.js";

async function open(browser, { theme = "light", history = true, tweak = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const db = makeDb();
  db.profiles[0].settings = { theme, customEquipment: [] };
  if (history) addHistory(db);
  if (tweak) tweak(db);
  await install(context, db); await installMaps(context, db);
  await context.addInitScript(sessionScript());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + e.message));
  await page.goto(URL_);
  await page.waitForTimeout(3200);
  return { context, page, db, errors };
}
const flat = (t) => t.replace(/\s+/g, " ").trim();
const openProgress = async (page) => {
  await page.click('[data-tab="profile"]'); await page.waitForTimeout(300);
  await page.click("#profile-progress"); await page.waitForTimeout(500);
};
const mineIn = (db, days) => db.workouts.filter((w) => w.user_id === ME && new Date(w.performed_at) >= new Date(Date.now() - days * 864e5)).length;
const sheet = (page) => page.innerText("#list-modal-body").then(flat);
/* a finger along the chart, from a to b (0..1 of its width) */
async function drag(page, sel, a, b) {
  const box = await page.locator(sel).boundingBox();
  const y = box.y + box.height / 2;
  await page.dispatchEvent(sel, "pointerdown", { clientX: box.x + box.width * a, clientY: y, pointerType: "touch", bubbles: true });
  for (let i = 1; i <= 5; i++) await page.dispatchEvent(sel, "pointermove", { clientX: box.x + box.width * (a + (b - a) * i / 5), clientY: y, pointerType: "touch", bubbles: true });
  await page.dispatchEvent(sel, "pointerup", { clientX: box.x + box.width * b, clientY: y, pointerType: "touch", bubbles: true });
}

for (const theme of ["light", "dark"]) {
  test(`Progress: everything at a glance, no searching needed (${theme})`, async ({ browser }) => {
    const { context, page, db, errors } = await open(browser, { theme });
    const T = theme + ": ";
    await openProgress(page);
    check(T + "3 months by default", (await page.innerText("#progress-range .selected")) === "3M");
    const ov = flat(await page.innerText("#progress-overview"));
    check(T + "overview: workouts in the range, weight lifted, PRs, cardio", new RegExp("^" + mineIn(db, 91) + " Workouts .*lb Lifted .*New PRs .*mi Cardio").test(ov), ov);
    check(T + "bars, one per week, with the weekly goal as a line", (await page.locator("#ov-bars rect").count()) >= 13 && /goal 3/.test(await page.innerHTML("#ov-bars")));
    check(T + "readout starts with the average", /a week on average/.test(flat(await page.innerText("#ov-readout"))));
    await drag(page, "#ov-bars", 0.97, 0.97);
    check(T + "tap a bar: that week's count", /^\d+ workouts? Week of [A-Z][a-z]{2} \d+$/.test(flat(await page.innerText("#ov-readout"))), await page.innerText("#ov-readout"));
    await page.screenshot({ path: `${SCREENS}/progress-${theme}.png` });

    const prs = await page.locator("#progress-prs .pr-row").allInnerTexts();
    const prNames = await page.locator("#progress-prs .pr-row strong").allInnerTexts();
    check(T + "new PRs: up to 5, one per exercise, each with how much it went up", prs.length === 5 && prs.every((t) => /▲ \d/.test(t)) &&
      new Set(prNames).size === 5, prs.join(" | "));
    const rows = await page.locator("#progress-body .ex-row").count();
    check(T + "every exercise trained, no search needed, each with a trend line", rows >= 10 && (await page.locator("#progress-body .ex-row svg.ex-spark").count()) >= 10);
    check(T + "the old list of dates and weights is gone", (await page.locator(".history-row").count()) === 0);
    const chips = await page.locator("#progress-groups .group-chip").allInnerTexts();
    check(T + "body-part filters, only for what you trained", chips.join(",") === "All,Chest,Back,Legs,Arms,Abs,Cardio", chips.join(","));
    await page.evaluate(() => document.getElementById("progress-groups").scrollIntoView());
    await page.screenshot({ path: `${SCREENS}/progress-${theme}-list.png` });
    await page.click('[data-group="abs"]'); await page.waitForTimeout(200);
    const abs = (await page.locator("#progress-body .ex-row strong").allInnerTexts()).sort();
    check(T + "Abs: the ab work only", abs.join(",") === "Crunch,Hanging Leg Raise,Plank", abs.join(","));
    await page.click('[data-group="all"]'); await page.fill("#progress-search", "curl"); await page.waitForTimeout(200);
    const curls = (await page.locator("#progress-body .ex-row").allInnerTexts()).map(flat);
    check(T + "search narrows it; dumbbell and machine curls are separate lines", curls.length === 2 &&
      curls.some((t) => /^Bicep Curl Dumbbell 12 sessions .* 37\.5 lb ▲ 12\.5 lb$/.test(t)) &&
      curls.some((t) => /^Bicep Curl Machine 3 sessions .* 80 lb ▲ 10 lb$/.test(t)), curls.join(" | "));
    await page.click('#progress-body .ex-row:has-text("Machine")'); await page.waitForTimeout(400);
    let cs = flat(await page.innerText("#list-modal-body"));
    check(T + "the machine curl's sheet: its own numbers only, and a switch to the dumbbell one", /^ARMS CHANGE · MACHINE (Machine|Dumbbell) (Machine|Dumbbell) 80 lb Best/.test(cs) && !/37\.5/.test(cs), cs.slice(0, 200));
    await page.click('[data-ex-equip*="Dumbbell"]'); await page.waitForTimeout(300);
    cs = flat(await page.innerText("#list-modal-body"));
    check(T + "switch: the dumbbell curls", /^ARMS CHANGE · DUMBBELL .* 37\.5 lb Best/.test(cs), cs.slice(0, 200));
    await page.click("#list-modal-close"); await page.waitForTimeout(300);
    await page.fill("#progress-search", "");
    check(T + "no page errors", errors.length === 0, errors.join(" | "));
    await context.close();
  });

  test(`Progress: one exercise, a chart you can drag along (${theme})`, async ({ browser }) => {
    const { context, page, errors } = await open(browser, { theme });
    const T = theme + ": ";
    await openProgress(page);
    await page.fill("#progress-search", "bench"); await page.waitForTimeout(200);
    await page.click("#progress-body [data-open-ex]"); await page.waitForTimeout(500);
    let t = await sheet(page);
    // bench went 155 -> 210 by 5s, one bad week (-10)
    check(T + "Best, estimated 1RM, sessions, and the change", /^CHEST CHANGE · BARBELL 210 lb Best .* 245 lb Est\. 1RM best set 12 Sessions since .*▲ \d+ lb in the last 3 months/.test(t), t);
    check(T + "chart, top set by default, readout on the latest session", (await page.locator("#ex-chart").count()) === 1 &&
      /^210 lb × 5 .*Push Day$/.test(flat(await page.innerText("#ex-readout"))), await page.innerText("#ex-readout"));
    await drag(page, "#ex-chart", 0.9, 0.02);
    const first = flat(await page.innerText("#ex-readout"));
    check(T + "drag to the start: the first session in range", /^1\d\d lb × 5 /.test(first) && !/^210/.test(first), first);
    check(T + "and the point lights up", (await page.locator('#ex-chart circle[r="6"][opacity="1"]').count()) === 1);
    await page.screenshot({ path: `${SCREENS}/progress-${theme}-bench.png` });
    await page.click('[data-measure="vol"]'); await page.waitForTimeout(300);
    check(T + "Volume: the same chart, in total weight", /^\d+(\.\d)?k lb/.test(flat(await page.innerText("#ex-readout"))), await page.innerText("#ex-readout"));
    await page.click('[data-ex-range="1m"]'); await page.waitForTimeout(300);
    t = await sheet(page);
    check(T + "1M: fewer points, change over the month", (await page.locator("#ex-chart circle").count()) < 10 && /in the last month/.test(t), t);
    check(T + "the screen behind follows the range", (await page.innerText("#progress-range .selected")) === "1M");
    check(T + "last time, in words", /Last time · .* 3\s?×\s?5 @ 210\s?lb/.test(t), t);
    await page.click("#list-modal-close"); await page.waitForTimeout(300);

    // a hold and a run chart their own way
    await page.click('[data-range="3m"]');
    await page.fill("#progress-search", "plank"); await page.click("#progress-body [data-open-ex]"); await page.waitForTimeout(400);
    check(T + "Plank: longest hold, as time", /^1:40 /.test(flat(await page.innerText("#ex-readout"))) && (await page.locator("[data-measure]").count()) === 0, await page.innerText("#ex-readout"));
    await page.click("#list-modal-close"); await page.waitForTimeout(300);
    await page.fill("#progress-search", "run"); await page.click('#progress-body .ex-row:has(strong:text-is("Run"))'); await page.waitForTimeout(400);
    const measures = await page.locator("[data-measure]").allInnerTexts();
    check(T + "Run: distance, pace and time", measures.join(",") === "Distance,Pace,Time", measures.join(","));
    await page.click('[data-measure="pace"]'); await page.waitForTimeout(300);
    check(T + "pace reads per mile", /^\d+:\d\d \/mi/.test(flat(await page.innerText("#ex-readout"))), await page.innerText("#ex-readout"));
    check(T + "faster is better: the change is green", (await page.locator(".ex-change .delta.is-up").count()) === 1);
    check(T + "no page errors", errors.length === 0, errors.join(" | "));
    await context.close();
  });
}

test("Progress: a PR opens its exercise; a quiet range says so; nothing logged says how to start", async ({ browser }) => {
  let { context, page, errors } = await open(browser);
  await openProgress(page);
  const name = (await page.locator("#progress-prs .pr-row strong").first().innerText()).trim();
  await page.click("#progress-prs .pr-row >> nth=0"); await page.waitForTimeout(400);
  check("tap a PR: that exercise's sheet", (await page.innerText("#list-modal-title")) === name);
  await page.click("#list-modal-close"); await page.waitForTimeout(300);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();

  ({ context, page, errors } = await open(browser, { history: false, tweak: (db) => { db.workouts = db.workouts.filter((w) => w.user_id !== ME); } }));
  await openProgress(page);
  const t = flat(await page.innerText("#screen-progress"));
  check("nothing logged: one clear line, no empty charts", /Log a workout to start seeing your progress here/.test(t) && (await page.locator("#ov-bars, .ex-row").count()) === 0, t.slice(0, 300));
  await context.close();
});

test("Abs: + Add Abs, pick a few, they come in as a circuit with last time's numbers", async ({ browser }) => {
  const { context, page, errors } = await open(browser);
  await page.click('[data-tab="log"]'); await page.waitForTimeout(400);
  check("+ Add Abs sits next to + Add Cardio", await page.locator("#add-abs-btn").isVisible() && await page.locator("#add-cardio-btn").isVisible());
  await page.click("#add-abs-btn"); await page.waitForTimeout(400);
  check("the sheet: the usual ab exercises, reps or hold", (await page.innerText("#list-modal-title")) === "Add abs" &&
    (await page.locator(".ab-pick").count()) >= 14 && /Plank Hold/.test(flat(await page.innerText(".ab-grid"))) && /Crunch Reps/.test(flat(await page.innerText(".ab-grid"))));
  check("nothing picked: can't add yet", await page.locator("#ab-go").isDisabled());
  await page.click('.ab-pick:has-text("Hanging Leg Raise")');
  await page.click('.ab-pick:has(.ab-pick-name:text-is("Plank"))');
  await page.click('.ab-pick:has(.ab-pick-name:text-is("Crunch"))');
  const num = (n) => page.locator('.ab-pick:has(.ab-pick-name:text-is("' + n + '")) .ab-pick-n').innerText();
  check("numbered in the order you tapped them", (await num("Hanging Leg Raise")) === "1" && (await num("Plank")) === "2" && (await num("Crunch")) === "3");
  check("as a circuit, on by default", await page.locator("#ab-circuit").isChecked() && /Add 3 exercises/.test(await page.innerText("#ab-go")));
  // your own
  await page.click("[data-ab-add]"); await page.fill("#ab-own-name", "toes to bar"); await page.click("#ab-own-save"); await page.waitForTimeout(200);
  check("your own: added to the list and picked", /Toes To Bar/.test(await page.innerText(".ab-grid")) && /Add 4 exercises/.test(await page.innerText("#ab-go")));
  await page.screenshot({ path: `${SCREENS}/abs-picker.png` });
  await page.click("#ab-go"); await page.waitForTimeout(500);
  const names = flat(await page.innerText("#exercise-blocks"));
  check("in the log, in order", /Hanging Leg Raise.*Plank.*Crunch.*Toes To Bar/.test(names), names.slice(0, 300));
  check("as one circuit: A1 to A4", /A1.*A2.*A3.*A4/.test(names), names.slice(0, 300));
  check("last time's numbers: 13 leg raises, a 1:40 plank", /13/.test(names) && /1:40|100/.test(await page.innerHTML("#exercise-blocks")), names.slice(0, 400));
  await page.screenshot({ path: `${SCREENS}/abs-log.png` });
  // the exercises are core, so Progress files them under Abs
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_v1")));
  check("your own is an ab exercise", st.exercises.some((e) => e.name === "Toes To Bar" && e.category === "core" && e.metric === "reps"));
  // circuit off
  await page.click("#add-abs-btn"); await page.waitForTimeout(300);
  await page.click('.ab-pick:has(.ab-pick-name:text-is("Russian Twist"))'); await page.click('.ab-pick:has(.ab-pick-name:text-is("Side Plank"))');
  await page.click("#ab-circuit"); await page.click("#ab-go"); await page.waitForTimeout(400);
  const after = flat(await page.innerText("#exercise-blocks"));
  check("circuit off: two on their own", /Russian Twist/.test(after) && /Side Plank/.test(after) && !/B1/.test(after), after.slice(-300));
  check("Side Plank is a hold", await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_v1")).exercises.some((e) => e.name === "Side Plank" && e.metric === "time")));
  // cardio has neither
  await page.click('#log-kind [data-kind="cardio"]'); await page.waitForTimeout(300);
  check("Cardio: no + Add Abs", !(await page.locator("#add-abs-btn").isVisible()));
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});

test("Abs: the card is set up for ab work; body parts can be changed", async ({ browser }) => {
  const { context, page, errors } = await open(browser);
  await page.click('[data-tab="log"]'); await page.waitForTimeout(400);
  await page.click("#add-abs-btn"); await page.waitForTimeout(300);
  await page.click('.ab-pick:has(.ab-pick-name:text-is("Plank"))');
  await page.click('.ab-pick:has(.ab-pick-name:text-is("Crunch"))');
  await page.click("#ab-circuit"); await page.click("#ab-go"); await page.waitForTimeout(400);
  const plank = page.locator(".exercise-block").nth(0), crunch = page.locator(".exercise-block").nth(1);
  check("Plank: Reps or Hold, nothing about distance", (await plank.locator(".metric-btn").allInnerTexts()).join(",") === "Reps,Hold" &&
    (await plank.locator(".metric-btn.selected").innerText()) === "Hold");
  check("a hold is minutes and seconds, no hours box", (await plank.locator(".dur-h").count()) === 0 && (await plank.locator(".dur-m").count()) >= 1 &&
    /Min\s*Sec/i.test(await plank.locator(".set-head").innerText()));
  check("last time's 1:40 reads as 1 and 40", (await plank.locator(".dur-m").first().inputValue()) === "1" && (await plank.locator(".dur-s").first().inputValue()) === "40");
  check("no weight unless you add it: no column, no equipment list", (await plank.locator(".set-v2").count()) === 0 && (await plank.locator(".equip-btn").count()) === 0 &&
    (await plank.locator("[data-ab-weight]").innerText()) === "+ Add weight");
  check("no drop sets on abs", (await plank.locator("[data-add-drop]").count()) === 0);
  await plank.locator("[data-ab-weight]").click(); await page.waitForTimeout(200);
  check("+ Add weight: an Added weight box, and plate, cable or machine", (await plank.locator(".set-v2").count()) >= 1 &&
    /\+ Weight/i.test(await plank.locator(".set-head").innerText()) &&
    (await plank.locator(".equip-btn").allInnerTexts()).join(",") === "Plate or dumbbell,Cable,Machine");
  await plank.locator(".set-v2").first().fill("25"); await page.waitForTimeout(100);
  // a hold typed as seconds tidies into minutes
  await plank.locator(".dur-m").first().fill(""); await plank.locator(".dur-s").first().fill("90"); await plank.locator(".dur-s").first().blur(); await page.waitForTimeout(100);
  check("90 seconds becomes 1:30", (await plank.locator(".dur-m").first().inputValue()) === "1" && (await plank.locator(".dur-s").first().inputValue()) === "30");
  check("a crunch done on the cable shows its weight and Cable", (await crunch.locator(".set-v2").count()) >= 1 &&
    (await crunch.locator(".equip-btn.selected").innerText()) === "Cable");
  await page.screenshot({ path: `${SCREENS}/abs-card.png` });
  await plank.locator("[data-ab-weight]").click(); await page.waitForTimeout(200);
  check("No weight: back to just the hold", (await plank.locator(".set-v2").count()) === 0);

  // a new exercise starts as Other; the ⋯ menu makes it an ab exercise
  await page.click("#add-exercise-btn"); await page.waitForTimeout(300);
  await page.fill("#exercise-search", "Sky Reach"); await page.waitForTimeout(250);
  await page.click("[data-create-ex]"); await page.waitForTimeout(300);
  const sky = page.locator(".exercise-block").last();
  check("Sky Reach: an ordinary card to start", (await sky.locator(".metric-btn").count()) === 3);
  await sky.locator("[data-ex-menu]").click(); await page.waitForTimeout(300);
  check("⋯ says its body part", /Body part: Other/.test(await page.innerText("#list-modal-body")));
  await page.click('[data-menu="part"]'); await page.waitForTimeout(300);
  check("the picker marks the current one", (await page.locator(".menu-row.is-current").innerText()).startsWith("Other"));
  await page.click('[data-body-part="abs"]'); await page.waitForTimeout(400);
  check("now Abs: the card turns into an ab card", (await sky.locator(".metric-btn").allInnerTexts()).join(",") === "Reps,Hold");
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_v1")));
  check("saved on the exercise", st.exercises.some((e) => e.name === "Sky Reach" && e.category === "core"));

  // and from Progress: an exercise's sheet changes it too
  await page.click('[data-tab="profile"]'); await page.waitForTimeout(300); await page.click("#profile-progress"); await page.waitForTimeout(400);
  await page.fill("#progress-search", "lat"); await page.click("#progress-body [data-open-ex]"); await page.waitForTimeout(400);
  check("the sheet says Back, with Change", /^BACK CHANGE/i.test(flat(await page.innerText(".ex-sheet-tag"))), await page.innerText(".ex-sheet-tag"));
  await page.click("#ex-part"); await page.waitForTimeout(300);
  await page.click('[data-body-part="shoulders"]'); await page.waitForTimeout(400);
  check("back on its sheet, now Shoulders", (await page.innerText("#list-modal-title")) === "Lat Pulldown" && /^SHOULDERS/.test(flat(await page.innerText(".ex-sheet-tag"))));
  await page.click("#list-modal-close"); await page.waitForTimeout(300);
  await page.fill("#progress-search", "");
  await page.click('[data-group="shoulders"]'); await page.waitForTimeout(200);
  check("Progress files it under Shoulders", (await page.locator("#progress-body .ex-row strong").allInnerTexts()).includes("Lat Pulldown"));
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});

test("Abs: names with a space count too (V Ups, Sit ups)", async ({ browser }) => {
  const { context, page } = await open(browser, { history: false });
  const groups = await page.evaluate(async () => {
    const m = await import("/src/progress.js");
    return ["V Ups", "V-Up", "Sit ups", "Jackknife", "Leg Curl", "Leg Raise"].map((n) => m.muscleGroup({ name: n, category: "other", metric: "reps" }));
  });
  check("V Ups, V-Up, Sit ups, Jackknife are abs; leg curl is legs; leg raise is abs", groups.join(",") === "abs,abs,abs,abs,legs,abs", groups.join(","));
  await context.close();
});
