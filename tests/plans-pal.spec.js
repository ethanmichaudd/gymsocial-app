/**
 * Planned workouts (plans.js), the workout pal (pal.js) and editing a piece
 * of equipment (settings.js).
 *
 * Runs the real app in a phone-sized browser against the stand-in Supabase
 * in tests/support/supabase.js. The pal's answers come from db.palReply.
 */
import { test } from "@playwright/test";
import { check, URL_, SCREENS } from "./support/harness.js";
import { makeDb, install, installMaps, sessionScript, ME, MAYA, W1, W2 } from "./support/supabase.js";

async function open(browser, { signedIn = true, theme = "light", reply = null, palOff = false, tweak = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const db = makeDb();
  db.profiles[0].settings = { theme, customEquipment: [] };
  if (reply) db.palReply = reply;
  if (palOff) db.palOff = true;
  if (tweak) tweak(db);
  await install(context, db); await installMaps(context, db);
  if (signedIn) await context.addInitScript(sessionScript());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + e.message));
  await page.goto(URL_);
  await page.waitForTimeout(signedIn ? 2800 : 1200);
  if (!signedIn && theme === "dark") { await page.click("#open-settings"); await page.click('[data-theme-set="dark"]'); await page.click("#open-settings"); }
  return { context, page, db, errors };
}
const shot = (page, name) => page.screenshot({ path: `${SCREENS}/${name}.png` });
const flat = (t) => t.replace(/\s+/g, " ").trim();
const state = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_v1")));
const mine = (st) => st.workouts.filter((w) => w.userId === st.me.id);
// the "Nice work" sheet after saving
const closeSummary = async (page) => { if (await page.locator("#list-modal-overlay.open").count()) { await page.click("#list-modal-close"); await page.waitForTimeout(300); } };
const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const dayKey = (d) => d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate();
const inDays = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; };

/* Shows the month a day is in (from whatever month is showing), then taps it. */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
async function tapDay(page, d) {
  const [name, year] = (await page.textContent("#cal-month")).trim().split(" ");
  const ahead = (d.getFullYear() - Number(year)) * 12 + d.getMonth() - MONTHS.indexOf(name);
  for (let i = 0; i < Math.abs(ahead); i++) { await page.click(ahead > 0 ? "#cal-next" : "#cal-prev"); await page.waitForTimeout(150); }
  await page.click(`[data-cal-day="${dayKey(d)}"]`); await page.waitForTimeout(250);
}

for (const theme of ["light", "dark"]) test(`Planned workouts by hand (${theme})`, async ({ browser }) => {
  const { context, page, errors } = await open(browser, { theme });
  const T = theme + ": ";
  const day = inDays(2);
  await tapDay(page, day);
  check(T + "a day ahead can be tapped, and offers to plan it", await page.locator("#day-plan").isVisible() && await page.locator("#day-pal").isVisible());
  await page.click("#day-plan"); await page.waitForTimeout(400);
  check(T + "the plan sheet: the edit sheet without gym, times, calories or photo",
    (await page.innerText("#edit-modal-title")) === "Plan a workout" &&
    await page.locator("#edit-gym").isHidden() && await page.locator("#edit-start").isHidden() &&
    await page.locator("#edit-calories").isHidden() && await page.locator("#edit-photo").isHidden() &&
    await page.locator("#edit-delete-btn").isHidden() && (await page.inputValue("#edit-date")) === ymd(day));
  await page.fill("#edit-title", "Leg Day");
  await page.click("#edit-add-exercise-btn"); await page.waitForTimeout(300);
  await page.fill("#exercise-search", "Back Squat"); await page.waitForTimeout(300);
  await page.locator("#exercise-modal-list .picker-row:not(.is-create)").first().click(); await page.waitForTimeout(300);
  await page.locator("#edit-exercise-blocks .set-v1").first().fill("5");
  await page.locator("#edit-exercise-blocks .set-v2").first().fill("250");
  await shot(page, `plan-${theme}-1-new`);
  await page.click("#edit-save-btn"); await page.waitForTimeout(500);
  let st = await state(page);
  const plan = (st.settings.plans || [])[0];
  check(T + "saved as a plan, not a workout", !!plan && plan.title === "Leg Day" && plan.date === ymd(day) && plan.exercises[0].sets[0].weight === 250 && mine(st).length === 1, JSON.stringify(plan));
  check(T + "a dashed ring on that day", (await page.locator(`[data-cal-day="${dayKey(day)}"] .cal-plan`).count()) === 1);
  check(T + "the day lists it", /Planned Leg Day/.test(flat(await page.innerText("#home-day"))) && /1 exercise/.test(await page.innerText("#home-day")));
  await shot(page, `plan-${theme}-2-calendar`);

  // ---- open it ----
  await page.click("[data-day-plan]"); await page.waitForTimeout(400);
  const sheet = flat(await page.innerText("#list-modal-body"));
  check(T + "tap it: what's planned, with Start, Edit, Move and Delete", /PLANNED/i.test(sheet) && /Leg Day/.test(sheet) && /Back Squat \(Barbell\) · 5 @ 250lb/.test(sheet) &&
    await page.locator("#plan-start").isVisible() && await page.locator("#plan-edit").isVisible() && (await page.locator("#plan-move").count()) === 1, sheet);
  await shot(page, `plan-${theme}-3-view`);
  // move it a day later
  const later = inDays(3);
  await page.locator("#plan-move").fill(ymd(later)); await page.waitForTimeout(400);
  st = await state(page);
  check(T + "Move: a new day", st.settings.plans[0].date === ymd(later));
  await page.click("#list-modal-close"); await page.waitForTimeout(250);

  // ---- logging something else leaves it alone ----
  await page.click('[data-tab="log"]'); await page.waitForTimeout(300);
  await page.click('#log-kind [data-kind="cardio"]'); await page.waitForTimeout(300);
  await page.fill(".is-cardio .c-m", "20");
  await page.click("#finish-workout-btn"); await page.waitForTimeout(300);
  if (await page.locator("#time-overlay.open").count()) { await page.click("#time-ok"); await page.waitForTimeout(250); }
  await page.click("#save-workout-btn"); await page.waitForTimeout(800);
  await closeSummary(page);
  st = await state(page);
  check(T + "a run logged meanwhile doesn't touch the plan", mine(st).length === 2 && !st.settings.plans[0].doneId);

  // ---- Start it ----
  await page.click('[data-tab="home"]'); await page.waitForTimeout(300);
  await tapDay(page, later);
  await page.click("[data-day-plan]"); await page.waitForTimeout(300);
  await page.click("#plan-start"); await page.waitForTimeout(500);
  check(T + "Start: the log fills in with the plan", (await page.inputValue("#log-title")) === "Leg Day" &&
    (await page.locator("#exercise-blocks .exercise-block").count()) === 1 &&
    (await page.locator("#exercise-blocks .set-v2").first().inputValue()) === "250");
  await page.click("#finish-workout-btn"); await page.waitForTimeout(300);
  if (await page.locator("#time-overlay.open").count()) { await page.click("#time-ok"); await page.waitForTimeout(250); }
  await page.click("#save-workout-btn"); await page.waitForTimeout(800);
  st = await state(page);
  check(T + "saved: the plan is done, linked to the workout", !!st.settings.plans[0].doneId && st.workouts.some((w) => w.id === st.settings.plans[0].doneId && w.title === "Leg Day"));
  await closeSummary(page);
  check(T + "and its ring is gone", (await page.locator(".cal-plan").count()) === 0);
  check(T + "no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Workout pal: a plan goes on the calendar", async ({ browser }) => {
  const d1 = ymd(inDays(1)), d3 = ymd(inDays(3)), past = ymd(inDays(-2));
  const reply = () => ({
    kind: "plans",
    message: "Here's a simple week: legs, then an easy run.",
    plans: [
      { date: d1, title: "Leg Day", note: "Heavy but clean.", exercises: [
        { name: "back squat", cardio: false, equipment: "Barbell", sets: [{ reps: 5, weight: 400 }, { reps: 5, weight: 400 }] },
        { name: "dumbbell lunges", cardio: false, equipment: null, sets: [{ reps: 10, weight: 30 }] }] },
      { date: d3, title: "Easy Run", exercises: [{ name: "Run", cardio: true, minutes: 30, distance: 3, distUnit: "mi" }] },
      { date: past, title: "Yesterday's", exercises: [{ name: "Run", cardio: true, minutes: 20 }] },
    ],
  });
  const { context, page, db, errors } = await open(browser, { reply });
  await page.click("#home-pal"); await page.waitForTimeout(400);
  const intro = flat(await page.innerText("#list-modal-body"));
  check("✦ Pal opens: hello, ideas, and the fine print about Gemini", /plan your training or log a workout/i.test(intro) && (await page.locator(".pal-chip").count()) === 3 && /Google Gemini/.test(intro) && /Not medical advice/.test(intro), intro);
  await shot(page, "pal-1-hello");
  await page.click(".pal-chip >> nth=0"); await page.waitForTimeout(100);
  check("an idea fills the box", (await page.inputValue("#pal-input")) === "Plan my week");
  await page.click("#pal-send"); await page.waitForTimeout(900);
  const sent = (db.pal || [])[0];
  check("sent: what you typed, your exercise names, signed in", !!sent && sent.body.message === "Plan my week" && sent.body.context.exercises.includes("Back Squat") &&
    /^Bearer /.test(sent.auth) && Array.isArray(sent.body.context.recent) && sent.body.context.recent.length >= 1, JSON.stringify(sent && sent.body.context).slice(0, 300));
  check("sent: nothing about friends or gyms", !/Maya|Planet Fitness|BU FitRec/.test(JSON.stringify(sent.body.context)));
  const cards = await page.locator(".pal-plan").allInnerTexts();
  check("two plan cards: a day in the past is left out", cards.length === 2 && !/Yesterday/.test(cards.join(" ")), cards.join(" | "));
  check("matched to your own exercises; dumbbell lunges → Lunge on Dumbbell", /Back Squat \(Barbell\)/.test(cards[0]) && /Lunge \(Dumbbell\)/.test(cards[0]), cards[0]);
  check("a planned weight is capped near what you last lifted (245 → 257.5, not 400)", /257\.5/.test(cards[0]) && !/400/.test(cards[0]), cards[0]);
  await shot(page, "pal-2-plan");
  await page.click("[data-pal-add]"); await page.waitForTimeout(400);
  let st = await state(page);
  check("Add: both on your calendar, marked as from the pal", st.settings.plans.length === 2 && st.settings.plans.every((p) => p.source === "ai") && mine(st).length === 1);
  check("and it says where they went", /On your calendar/.test(await page.innerText("#list-modal-body")));
  await page.click("[data-pal-cal]"); await page.waitForTimeout(400);
  check("See my calendar: rings on those days", (await page.locator(".cal-plan").count()) >= 1 && (await page.locator(".cal-day.is-planned").count()) >= 1);
  await shot(page, "pal-3-calendar");
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Workout pal: log a workout from a sentence", async ({ browser }) => {
  const reply = () => ({
    kind: "log", message: "Got it: bench, then a run.",
    exercises: [
      { name: "Bench Press", cardio: false, equipment: "Barbell", sets: [{ reps: 8, weight: 185 }, { reps: 8, weight: 185 }, { reps: 8, weight: 185 }] },
      { name: "run", cardio: true, distance: 2, distUnit: "mi", minutes: 18 },
    ],
  });
  const { context, page, errors } = await open(browser, { reply });
  await page.click('[data-tab="log"]'); await page.waitForTimeout(300);
  await page.click("#log-pal"); await page.waitForTimeout(300);
  await page.fill("#pal-input", "3x8 bench at 185, then a 2 mile run in 18 min");
  await page.keyboard.press("Enter"); await page.waitForTimeout(800);
  const card = flat(await page.innerText(".pal-extra"));
  check("shows what it understood before anything changes", /Bench Press \(Barbell\) · 3×8 × 185/.test(card) || /Bench Press \(Barbell\) · 3×8/.test(card), card);
  check("nothing in your log yet", mine(await state(page)).length === 1);
  await shot(page, "pal-4-log");
  await page.click("[data-pal-log]"); await page.waitForTimeout(500);
  check("Put it in my log: the Log screen, filled in", await page.evaluate(() => document.getElementById("screen-log").classList.contains("active")) &&
    (await page.locator("#exercise-blocks .exercise-block").count()) === 2);
  check("the sets came through", (await page.locator("#exercise-blocks .set-v1").first().inputValue()) === "8" && (await page.locator("#exercise-blocks .set-v2").first().inputValue()) === "185");
  check("not saved until you Finish", mine(await state(page)).length === 1);
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Workout pal: not switched on, the daily limit, and signed out", async ({ browser }) => {
  let { context, page, errors } = await open(browser, { palOff: true });
  await page.click("#home-pal"); await page.waitForTimeout(300);
  await page.fill("#pal-input", "Plan my week"); await page.click("#pal-send"); await page.waitForTimeout(700);
  check("before it's deployed: says so, nothing breaks", /isn't switched on yet/.test(await page.innerText(".pal-thread")) && errors.length === 0, errors.join(" || "));
  await context.close();

  ({ context, page, errors } = await open(browser, { reply: () => ({ status: 429, body: { error: "That's today's 25 asks. The pal is back tomorrow.", code: "limit" } }) }));
  await page.click("#home-pal"); await page.waitForTimeout(300);
  await page.fill("#pal-input", "hi"); await page.click("#pal-send"); await page.waitForTimeout(700);
  check("over the daily limit: the server's words", /today's 25 asks/.test(await page.innerText(".pal-thread")));
  await context.close();

  ({ context, page, errors } = await open(browser, { signedIn: false }));
  await page.click("#home-pal"); await page.waitForTimeout(300);
  check("signed out: a sign-in card, no box", /Sign in to use it/.test(await page.innerText("#list-modal-body")) && (await page.locator("#pal-input").count()) === 0);
  await page.click('[data-cal-day]:last-of-type').catch(() => {});
  check("signed out: no planning offered", (await page.locator("#day-plan").count()) === 0);
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

for (const theme of ["light", "dark"]) test(`Equipment: name, load style, hide, delete (${theme})`, async ({ browser }) => {
  const { context, page, errors } = await open(browser, { theme });
  const T = theme + ": ";
  await page.click("#open-settings"); await page.waitForTimeout(300);
  await page.locator('[data-edit-equip="Dumbbell"]').click(); await page.waitForTimeout(300);
  const body = flat(await page.innerText("#list-modal-body"));
  check(T + "a built-in: fixed name, its load style picked (Per hand)", /Built in/.test(body) && (await page.locator('[data-load="perHand"].selected').count()) === 1 && (await page.locator("#equip-name").count()) === 0, body);
  await shot(page, `equip-${theme}-1`);
  await page.click('[data-load="total"]');
  check(T + "picking one explains it", /whole weight/.test(await page.innerText("#load-help")));
  await page.click("#equip-save"); await page.waitForTimeout(300);
  check(T + "saved: Dumbbell now counts the number as the total", (await state(page)).settings.equipmentModes.Dumbbell === "total");
  await page.locator('[data-edit-equip="Dumbbell"]').click(); await page.waitForTimeout(300);
  await page.click("#equip-hide"); await page.waitForTimeout(300);
  check(T + "hide a built-in", (await state(page)).settings.hiddenEquipment.includes("Dumbbell"));

  // your own: add, use it, rename (the workout follows), delete
  await page.fill("#set-equip", "ez bar"); await page.click("[data-add-equip]"); await page.waitForTimeout(200);
  await page.click("#open-settings"); await page.waitForTimeout(200);
  await page.click('[data-tab="log"]'); await page.waitForTimeout(300);
  await page.click("#add-exercise-btn"); await page.waitForTimeout(300);
  await page.fill("#exercise-search", "Back Squat"); await page.waitForTimeout(300);
  await page.locator("#exercise-modal-list .picker-row:not(.is-create)").first().click(); await page.waitForTimeout(300);
  await page.locator('#exercise-blocks [data-equip="0:Ez Bar"]').click(); await page.waitForTimeout(200);
  await page.click("#open-settings"); await page.waitForTimeout(300);
  await page.locator('[data-edit-equip="Ez Bar"]').click(); await page.waitForTimeout(300);
  await page.fill("#equip-name", "EZ curl bar");
  await page.click('[data-load="perSide"]');
  await page.click("#equip-save"); await page.waitForTimeout(400);
  let st = await state(page);
  check(T + "rename: the list, its load style and the workout you're logging all follow",
    st.settings.customEquipment.includes("EZ Curl Bar") && !st.settings.customEquipment.includes("Ez Bar") && st.settings.equipmentModes["EZ Curl Bar"] === "perSide" &&
    await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_draft_v1")).exercises[0].equipment === "EZ Curl Bar"), JSON.stringify(st.settings.customEquipment));
  await page.locator('[data-edit-equip="EZ Curl Bar"]').click(); await page.waitForTimeout(300);
  await page.click("#equip-delete"); await page.waitForTimeout(300);
  await page.click("#confirm-yes"); await page.waitForTimeout(400);
  st = await state(page);
  check(T + "delete (after asking)", !st.settings.customEquipment.includes("EZ Curl Bar") && (await page.locator('[data-edit-equip="EZ Curl Bar"]').count()) === 0);
  check(T + "no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Workout pal: Google busy, it asks again by itself, then offers Try again", async ({ browser }) => {
  let n = 0;
  const busy = { status: 503, body: { error: "Google's AI is busy right now. Try again in a minute.", code: "busy", detail: "gemini: 503 high demand" } };
  // busy, busy (after its own retry), then fine when you tap Try again
  const { context, page, db, errors } = await open(browser, { reply: () => (++n <= 2 ? busy : { kind: "answer", message: "Back now! What should we plan?" }) });
  await page.click("#home-pal"); await page.waitForTimeout(300);
  await page.fill("#pal-input", "Plan my week"); await page.click("#pal-send"); await page.waitForTimeout(800);
  check("busy: says it'll try again, no error yet", /busy\. Trying again/.test(await page.innerText(".pal-thread")) && (await page.locator(".pal-msg.is-error").count()) === 0);
  await page.waitForTimeout(6800);
  check("asked once more by itself, then: busy, with Try again (no technical text)", db.pal.length === 2 && /busy right now/.test(await page.innerText(".pal-msg.is-error")) &&
    (await page.locator("[data-pal-retry]").count()) === 1 && (await page.locator(".pal-detail").count()) === 0);
  await page.click("[data-pal-retry]"); await page.waitForTimeout(800);
  check("Try again: the answer, and the error is gone", /Back now/.test(await page.innerText(".pal-thread")) && (await page.locator(".pal-msg.is-error").count()) === 0 && db.pal.length === 3);
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Workout pal: what you said wins over a look-alike from your list", async ({ browser }) => {
  // the AI "matched" everything to Bicep Curl and Tricep Pushdown (as it did on a real phone)
  const set4 = (reps, weight) => [1, 2, 3, 4].map(() => ({ reps, weight }));
  const reply = () => ({
    kind: "log", message: "Arm day, got it.",
    exercises: [
      { name: "Bicep Curl", said: "barbell curl", cardio: false, equipment: "Barbell", sets: set4(10, 65) },
      { name: "Tricep Pushdown", said: "skull crushers", cardio: false, equipment: "Barbell", sets: set4(10, 60) },
      { name: "Bicep Curl", said: "hammer curls with dumbbells", cardio: false, equipment: "Dumbbell", sets: set4(12, 30) },
      { name: "Tricep Pushdown", said: "cable tricep pushdown", cardio: false, equipment: "Cable", sets: set4(15, 50) },
      { name: "Bicep Curl", said: "preacher curl machine", cardio: false, equipment: "Machine", sets: set4(10, 70) },
      { name: "Tricep Pushdown", said: "overhead dumbbell extension", cardio: false, equipment: "Dumbbell", sets: set4(12, 45) },
    ],
  });
  const { context, page, errors } = await open(browser, { reply });
  await page.click("#home-pal"); await page.waitForTimeout(300);
  await page.fill("#pal-input", "Log my arm day"); await page.click("#pal-send"); await page.waitForTimeout(800);
  const lines = await page.locator(".pal-extra .pal-plan-ex").allInnerTexts();
  const names = lines.map((l) => l.split(" · ")[0]);
  check("six different exercises, as you said them", names.join(" | ") ===
    "Bicep Curl (Barbell) | Skull Crusher (Barbell) | Hammer Curl (Dumbbell) | Tricep Pushdown (Cable) | Preacher Curl (Machine) | Overhead Extension (Dumbbell)", names.join(" | "));
  await page.click("[data-pal-log]"); await page.waitForTimeout(500);
  check("24 sets in the log", (await page.locator("#exercise-blocks .set-v1").count()) === 24);
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Spark remembers what you tell it", async ({ browser }) => {
  let n = 0;
  const reply = (body) => (++n === 1
    ? { kind: "answer", message: "Got it, I'll plan around your shoulder.", remember: ["Bad left shoulder", "Training for a 5K in March"] }
    : { kind: "answer", message: "Sure!" });
  const { context, page, db, errors } = await open(browser, { reply });
  await page.click("#home-pal"); await page.waitForTimeout(300);
  check("a way to see what it remembers", /What Spark remembers about you/.test(await page.innerText("#pal-notes-open")));
  await page.fill("#pal-input", "I have a bad left shoulder and I'm training for a 5K in March"); await page.click("#pal-send"); await page.waitForTimeout(800);
  check("says what it kept, with Undo", /Remembered: Bad left shoulder; Training for a 5K in March/.test(await page.innerText(".pal-thread")) && (await page.locator("[data-pal-undo]").count()) === 1);
  let st = await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_v1")).settings.palNotes.map((x) => x.text));
  check("kept in your settings (so they sync)", st.join("|") === "Bad left shoulder|Training for a 5K in March", st.join("|"));
  await page.fill("#pal-input", "plan tomorrow"); await page.click("#pal-send"); await page.waitForTimeout(800);
  check("sent along with the next question", db.pal[1].body.context.notes.join("|") === "Bad left shoulder|Training for a 5K in March", JSON.stringify(db.pal[1].body.context.notes));
  // see them, delete one, add one
  await page.click("#pal-notes-open"); await page.waitForTimeout(200);
  check("the list", (await page.locator(".pal-note").count()) === 2 && await page.locator("#pal-input").isHidden());
  await page.screenshot({ path: SCREENS + "/pal-notes.png" });
  await page.locator("[data-note-del]").first().click(); await page.waitForTimeout(150);
  await page.fill("#pal-note-input", "no squat rack at my gym"); await page.click("#pal-note-add"); await page.waitForTimeout(150);
  st = await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_v1")).settings.palNotes.map((x) => x.text));
  check("delete one, add your own", st.join("|") === "Training for a 5K in March|no squat rack at my gym", st.join("|"));
  await page.click("#pal-notes-back"); await page.waitForTimeout(150);
  check("back to the chat", await page.locator("#pal-input").isVisible() && /\(2\)/.test(await page.innerText("#pal-notes-open")));
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

/* three of your legs days went Back Squat, Leg Press, Calf Raise; one went Back Squat, Calf Raise */
function legDays(d) {
  const EX3 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3", EX4 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4";
  d.exercises.push({ id: EX3, owner_id: ME, name: "Leg Press", category: "legs", metric: "reps" }, { id: EX4, owner_id: ME, name: "Calf Raise", category: "legs", metric: "reps" });
  const base = d.workouts.find((w) => w.id === W1);
  const day = (i, order) => {
    const w = JSON.parse(JSON.stringify(base));
    w.id = "dddddddd-dddd-4ddd-8ddd-dddddddddd0" + i; w.title = "Legs " + i;
    const when = new Date(Date.now() - (i + 2) * 86400000); w.performed_at = when.toISOString(); w.ended_at = null;
    const tmpl = w.workout_exercises[0];
    w.workout_exercises = order.map((ex, j) => {
      const id = crypto.randomUUID();
      return { ...tmpl, id, workout_id: w.id, exercise_id: ex, order_index: j, workout_sets: tmpl.workout_sets.map((st) => ({ ...st, id: crypto.randomUUID(), workout_exercise_id: id, weight: ex === EX3 ? 360 : st.weight })) };
    });
    d.workouts.push(w);
  };
  const EX1 = base.workout_exercises[0].exercise_id;
  day(1, [EX1, EX3, EX4]); day(2, [EX1, EX3, EX4]); day(3, [EX1, EX3, EX4]); day(4, [EX1, EX4]);
}

test("Next up: what you usually do next, from your own workouts", async ({ browser }) => {
  const { context, page, errors } = await open(browser, { tweak: legDays });
  await page.click('[data-tab="log"]'); await page.waitForTimeout(400);
  check("nothing added yet: no suggestions", await page.locator("#next-up").isHidden());
  await page.click("#add-exercise-btn"); await page.waitForTimeout(300);
  await page.fill("#exercise-search", "Back Squat"); await page.waitForTimeout(300);
  await page.locator("#exercise-modal-list .picker-row:not(.is-create)").first().click(); await page.waitForTimeout(300);
  const chips = await page.locator("#next-up .next-up-chip").allInnerTexts();
  check("after Back Squat: Leg Press first (3 times), then Calf Raise (once)", chips.join(" | ") === "+ Leg Press | + Calf Raise", chips.join(" | "));
  await page.screenshot({ path: SCREENS + "/next-up.png" });
  await page.locator('#next-up .next-up-chip', { hasText: "Leg Press" }).click(); await page.waitForTimeout(300);
  check("one tap adds it, filled in from last time", (await page.locator("#exercise-blocks .exercise-block").count()) === 2 && (await page.locator("#exercise-blocks .exercise-block").nth(1).locator(".set-v2").first().inputValue()) === "360");
  check("and the next one after that", (await page.locator("#next-up .next-up-chip").allInnerTexts()).join("|") === "+ Calf Raise");
  await page.click('#log-kind [data-kind="cardio"]'); await page.waitForTimeout(300);
  check("not on a cardio log", await page.locator("#next-up").isHidden());
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Swipe a superset in a friend's workout: Add superset brings both, still paired", async ({ browser }) => {
  const tweak = (d) => {
    const w = d.workouts.find((x) => x.id === W2);
    const a = w.workout_exercises[0];
    const id = crypto.randomUUID();
    const b = { ...a, id, exercise_id: d.workouts.find((x) => x.id === W1).workout_exercises[0].exercise_id, order_index: 1,
      workout_sets: a.workout_sets.map((st) => ({ ...st, id: crypto.randomUUID(), workout_exercise_id: id, weight: 135 })) };
    a.superset_group = "ss-maya"; b.superset_group = "ss-maya";
    w.workout_exercises.push(b);
  };
  const { context, page, errors } = await open(browser, { tweak });
  await page.click('[data-tab="friends"]'); await page.waitForTimeout(600);
  await page.locator(".feed-card", { hasText: "Maya" }).first().locator(".feed-body").click(); await page.waitForTimeout(500);
  await page.locator("#list-modal-body [data-swipe-more]").first().click(); await page.waitForTimeout(300);
  check("a superset row has Add superset as well as Add to workout", (await page.locator('[data-ex-ss="0"]').count()) === 1 && (await page.locator('[data-ex-add="0"]').count()) === 1);
  await page.screenshot({ path: SCREENS + "/superset-swipe.png" });
  await page.click('[data-ex-ss="0"]'); await page.waitForTimeout(400);
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("gymsocial_draft_v1")));
  check("both exercises added, paired as a superset", draft.exercises.length === 2 && !!draft.exercises[0].superset && draft.exercises[0].superset === draft.exercises[1].superset, JSON.stringify(draft.exercises.map((e) => e.superset)));
  check("says what it added", /Added the superset: Bench Press \+ Back Squat/.test(await page.innerText("#toast")), await page.innerText("#toast"));
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Next up follows the kind of day: on a Back plan, your back days come first", async ({ browser }) => {
  const LP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeee0a1", ROW = "eeeeeeee-eeee-4eee-8eee-eeeeeeeee0a2", FP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeee0a3", LEGP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeee0a4";
  const tweak = (d) => {
    d.exercises.push(
      { id: LP, owner_id: ME, name: "Lat Pulldown", category: "pull", metric: "reps" },
      { id: ROW, owner_id: ME, name: "Seated Row", category: "pull", metric: "reps" },
      { id: FP, owner_id: ME, name: "Face Pull", category: "pull", metric: "reps" },
      { id: LEGP, owner_id: ME, name: "Leg Press", category: "legs", metric: "reps" });
    const base = d.workouts.find((w) => w.id === W1);
    let n = 0;
    const day = (title, order) => {
      const w = JSON.parse(JSON.stringify(base));
      n++;
      w.id = "cccccccc-dddd-4ddd-8ddd-dddddddddd" + String(n).padStart(2, "0"); w.title = title;
      w.performed_at = new Date(Date.now() - (n + 2) * 86400000).toISOString(); w.ended_at = null;
      const tmpl = w.workout_exercises[0];
      w.workout_exercises = order.map((ex, j) => {
        const id = crypto.randomUUID();
        return { ...tmpl, id, workout_id: w.id, exercise_id: ex, order_index: j, workout_sets: tmpl.workout_sets.map((st) => ({ ...st, id: crypto.randomUUID(), workout_exercise_id: id })) };
      });
      d.workouts.push(w);
    };
    // more often overall: Lat Pulldown then Leg Press (on full-body days)...
    for (let i = 0; i < 4; i++) day("Full Body", [LP, LEGP]);
    // ...but on back days, Lat Pulldown then Seated Row, then Face Pull
    day("Back", [LP, ROW, FP]); day("Back Day", [LP, ROW, FP]);
  };
  const { context, page, errors } = await open(browser, { tweak });
  const tomorrow = inDays(1);
  await tapDay(page, tomorrow);
  await page.click("#day-plan"); await page.waitForTimeout(400);
  await page.fill("#edit-title", "Back"); await page.waitForTimeout(400);
  check("nothing added yet: no suggestions", await page.locator("#edit-next-up").isHidden());
  await page.click("#edit-add-exercise-btn"); await page.waitForTimeout(300);
  await page.fill("#exercise-search", "Lat Pulldown"); await page.waitForTimeout(300);
  await page.locator("#exercise-modal-list .picker-row:not(.is-create)").first().click(); await page.waitForTimeout(300);
  const chips = await page.locator("#edit-next-up .next-up-chip").allInnerTexts();
  check("after Lat Pulldown: Seated Row first (your back days), then Leg Press (other days)", chips[0] === "+ Seated Row" && chips.includes("+ Leg Press"), chips.join(" | "));
  await page.screenshot({ path: SCREENS + "/next-up-plan.png" });
  await page.fill("#edit-title", ""); await page.waitForTimeout(400);
  const plain = await page.locator("#edit-next-up .next-up-chip").allInnerTexts();
  check("no title: what you do most after it anywhere (Leg Press)", plain[0] === "+ Leg Press", plain.join(" | "));
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Spark follows the chat: repeat a day, then add to it instead of asking what you mean", async ({ browser }) => {
  const d1 = ymd(inDays(1)), d2 = ymd(inDays(2));
  const back = [{ name: "Back Squat", cardio: false, equipment: "Barbell", sets: [] }];       // no sets: what you did last time
  const abs = [{ name: "Hanging Leg Raise", cardio: false, sets: [{ reps: 12 }, { reps: 12 }] }, { name: "Plank", cardio: false, sets: [{ seconds: 60 }] }];
  const replies = [
    // 1. "Here's your plan!" with nothing usable: it must not pretend
    { kind: "plans", message: "Here is your Back Day routine set for tomorrow!", plans: [{ date: "2020-01-01", title: "Back Day", exercises: back }] },
    // 2. the repeat, its sets missing
    { kind: "plans", message: "Here's your back day again for tomorrow.", plans: [{ date: d1, title: "Back Day", exercises: back }] },
    // 3. an ab day on the day after
    { kind: "plans", message: "Here's an ab day.", plans: [{ date: d2, title: "Ab Day", exercises: abs }] },
    // 4. "add it after the back day": the whole back day, abs at the end, replacing it
    { kind: "plans", message: "Here's tomorrow's back day with the abs after it.", plans: [{ date: d1, title: "Back & Abs", replaces: "Back Day", exercises: back.concat(abs) }] },
  ];
  let n = 0;
  const { context, page, db, errors } = await open(browser, { reply: () => replies[n++] });
  const say = async (t) => { await page.fill("#pal-input", t); await page.click("#pal-send"); await page.waitForTimeout(900); };
  await page.click("#home-pal"); await page.waitForTimeout(300);

  await say("I plan on repeating my back day tomorrow. Plan it for me");
  let thread = flat(await page.innerText(".pal-thread"));
  check("no plan it could use: says so, never 'set for tomorrow' with no card", !/set for tomorrow/.test(thread) && /couldn.t put that plan together/.test(thread) &&
    (await page.locator(".pal-plan").count()) === 0, thread);
  check("the first ask has no history yet", Array.isArray(db.pal[0].body.history) && db.pal[0].body.history.length === 0);

  await say("Try again please");
  const cards = await page.locator(".pal-plan").allInnerTexts();
  check("a planned exercise with no sets gets last time's (Back Squat 245)", cards.length === 1 && /Back Squat \(Barbell\).*245/.test(flat(cards[0])), cards.join(" | "));
  check("the second ask carries the chat: both questions and Spark's honest reply", (() => {
    const h = db.pal[1].body.history;
    return h.length === 2 && h[0].who === "me" && /repeating my back day/.test(h[0].text) && h[1].who === "pal" && /couldn.t put that plan together/.test(h[1].text);
  })(), JSON.stringify(db.pal[1].body.history));
  await page.click('[data-pal-add="3"]'); await page.waitForTimeout(400);
  let st = await state(page);
  check("added: one Back Day tomorrow", st.settings.plans.length === 1 && st.settings.plans[0].title === "Back Day" && st.settings.plans[0].date === d1);

  await say("Now plan me an ab workout");
  check("the plan on the calendar is sent with its exercises", (db.pal[2].body.context.planned || []).some((p) => p.startsWith(d1 + " Back Day: Back Squat")), JSON.stringify(db.pal[2].body.context.planned));
  await say("Don't add it to Thursday's, add it after the back day");
  const h = db.pal[3].body.history;
  check("Spark sees the Ab Day it proposed and that Back Day is on the calendar", /Ab Day.*Hanging Leg Raise/.test(h[h.length - 1].text) &&
    h.some((t) => /added to their calendar.*Back Day/.test(t.text)), JSON.stringify(h.slice(-2)));
  thread = flat(await page.innerText(".pal-thread"));
  check("the Ab Day card steps aside: its exercises moved into the back day", /Changed in the plan below/.test(thread) &&
    (await page.locator("[data-pal-add]").count()) === 1, thread);
  const last = page.locator(".pal-extra").last();
  check("the update card: back first, then abs, and its button says Update",
    /Update/.test(await last.innerText()) && /Back Squat[\s\S]*Hanging Leg Raise[\s\S]*Plank/.test(await last.innerText()) &&
    /Update my calendar/.test(await last.locator("[data-pal-add]").innerText()), await last.innerText());
  await shot(page, "pal-update");
  await last.locator("[data-pal-add]").click(); await page.waitForTimeout(400);
  st = await state(page);
  check("Update: the back day is replaced, not doubled, abs at the end", st.settings.plans.length === 1 && st.settings.plans[0].title === "Back & Abs" &&
    st.settings.plans[0].date === d1 && st.settings.plans[0].exercises.length === 3 && !("replaces" in st.settings.plans[0]), JSON.stringify(st.settings.plans));
  check("and it says it updated it", /Updated your plan for/.test(await page.innerText(".pal-thread")));
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Spark: a newer plan for the same day replaces the card you hadn't added", async ({ browser }) => {
  const d1 = ymd(inDays(1)), d3 = ymd(inDays(3));
  const run = (m) => ({ name: "Run", cardio: true, minutes: m });
  const replies = [
    { kind: "plans", message: "Two days.", plans: [{ date: d1, title: "Easy Run", exercises: [run(20)] }, { date: d3, title: "Leg Day", exercises: [{ name: "Back Squat", cardio: false, sets: [{ reps: 5, weight: 225 }] }] }] },
    { kind: "plans", message: "Longer run, then.", plans: [{ date: d1, title: "Easy Run", exercises: [run(40)] }] },
  ];
  let n = 0;
  const { context, page, errors } = await open(browser, { reply: () => replies[n++] });
  await page.click("#home-pal"); await page.waitForTimeout(300);
  await page.fill("#pal-input", "Plan a run and a leg day"); await page.click("#pal-send"); await page.waitForTimeout(900);
  await page.fill("#pal-input", "Make the run 40 minutes"); await page.click("#pal-send"); await page.waitForTimeout(900);
  const thread = flat(await page.innerText(".pal-thread"));
  check("the old run is gone from the first card, which says a day changed below", /1 day was changed in the plan below/.test(thread) &&
    (await page.locator(".pal-plan").count()) === 2, thread);
  check("each card has its own Add button", (await page.locator("[data-pal-add]").count()) === 2);
  await page.click('[data-pal-add="1"]'); await page.waitForTimeout(300);     // the leg day, from the first card
  await page.click('[data-pal-add="3"]'); await page.waitForTimeout(300);     // the 40-minute run
  const st = await state(page);
  const runs = st.settings.plans.filter((p) => p.title === "Easy Run");
  check("both added from their own cards: one 40-minute run, one leg day", st.settings.plans.length === 2 && runs.length === 1 &&
    runs[0].exercises[0].sets[0].seconds === 2400 && st.settings.plans.some((p) => p.title === "Leg Day" && p.date === d3), JSON.stringify(st.settings.plans));
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Spark: a real back-and-forth, then a 4-week marathon block", async ({ browser }) => {
  // 20 runs over 4 weeks: 5 a week, long run on Sunday-ish, details in the note
  const runs = [];
  for (let w = 0; w < 4; w++) for (let r = 0; r < 5; r++) {
    const day = 1 + w * 7 + [0, 1, 3, 4, 6][r];
    const long = r === 4;
    runs.push({ date: ymd(inDays(day)), title: long ? "Long Run" : r === 2 ? "Tempo Run" : "Easy Run",
      note: long ? "Conversational pace the whole way." : r === 2 ? "1 mi easy, 3 mi at tempo, 1 mi easy." : "Easy, conversational pace.",
      exercises: [{ name: "Run", cardio: true, distance: long ? 8 + w : 4, distUnit: "mi" }] });
  }
  const answer = (m) => ({ kind: "answer", message: m });
  const replies = [
    answer("Nice! When is the race, and how far do you run now?"),
    { ...answer("April 19 gives you about 20 weeks. I'll remember it."), remember: ["Marathon on April 19, 2027"] },
    { kind: "plans", message: "Here are weeks 1 to 4 of your build. Ask for the next block when you're close.", plans: runs },
    answer("Long runs grow about a mile a week so your legs adapt without getting hurt."),
  ];
  let n = 0;
  const { context, page, db, errors } = await open(browser, { reply: () => replies[n++] });
  const say = async (t) => { await page.fill("#pal-input", t); await page.press("#pal-input", "Enter"); await page.waitForTimeout(900); };
  await page.click("#home-pal"); await page.waitForTimeout(300);
  await say("I'm training for my first marathon");
  await say("It's April 19 and I run about 15 miles a week");
  await say("Plan my training");
  await say("Why does the long run go up each week?");
  const thread = flat(await page.innerText(".pal-thread"));
  check("4 questions, 4 answers, in order", (await page.locator(".pal-msg.is-me").count()) === 4 && (await page.locator(".pal-msg.is-pal").count()) === 4 &&
    /first marathon.*When is the race.*April 19 and I run.*20 weeks.*Plan my training.*weeks 1 to 4.*Why does the long run.*grow about a mile/.test(thread), thread.slice(0, 500));
  check("each ask carries everything before it", db.pal.map((p) => p.body.history.length).join(",") === "0,2,4,6", db.pal.map((p) => p.body.history.length).join(","));
  check("the last ask knows the plan it showed", /weeks 1 to 4[\s\S]*Plan shown, not added yet[\s\S]*Long Run/.test(db.pal[3].body.history[5].text), db.pal[3].body.history[5].text.slice(0, 200));
  check("the race date is remembered", (await state(page)).settings.palNotes.some((x) => /April 19/.test(x.text)));
  check("all 20 runs shown, with their notes", (await page.locator(".pal-plan").count()) === 20 && /3 mi at tempo/.test(thread));
  check("one button for all 20", /Add 20 days to my calendar/.test(await page.innerText("[data-pal-add]")));
  await page.click("[data-pal-add]"); await page.waitForTimeout(400);
  const st = await state(page);
  check("20 runs on the calendar, long runs 8 to 11 mi", st.settings.plans.length === 20 &&
    st.settings.plans.filter((p) => p.title === "Long Run").map((p) => p.exercises[0].sets[0].distance).join(",") === "8,9,10,11");
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});

test("Spark names workouts: a log gets a title, a plan can be renamed", async ({ browser }) => {
  const d1 = ymd(inDays(1));
  const curls = [{ name: "Bicep Curl", said: "curls", cardio: false, equipment: "Dumbbell", sets: [{ reps: 10, weight: 30 }, { reps: 10, weight: 30 }] }];
  const replies = [
    { kind: "log", title: "Arm Day", message: "Logged your arm day.", exercises: curls },
    { kind: "log", title: "Arm Day", message: "Added the curls.", exercises: curls },
    { kind: "plans", message: "Here's tomorrow.", plans: [{ date: d1, title: "Back Day", exercises: [{ name: "Back Squat", cardio: false, sets: [{ reps: 5, weight: 225 }] }] }] },
    { kind: "plans", message: "Renamed it.", plans: [{ date: d1, title: "Pull Day", replaces: "Back Day", exercises: [{ name: "Back Squat", cardio: false, sets: [{ reps: 5, weight: 225 }] }] }] },
  ];
  let n = 0;
  const { context, page, errors } = await open(browser, { reply: () => replies[n++] });
  const say = async (t) => { await page.fill("#pal-input", t); await page.click("#pal-send"); await page.waitForTimeout(900); };
  await page.click('[data-tab="log"]'); await page.waitForTimeout(300);
  await page.click("#log-pal"); await page.waitForTimeout(300);
  await say("2x10 curls with 30s, call it arm day");
  check("the log card shows the name", /Arm Day/.test(await page.locator(".pal-extra").last().innerText()));
  await page.click("[data-pal-log]"); await page.waitForTimeout(500);
  check("Put it in my log: the workout is named", (await page.inputValue("#log-title")) === "Arm Day");

  // your own name stays when you already typed one
  await page.fill("#log-title", "Guns"); await page.dispatchEvent("#log-title", "input");
  await page.click("#log-pal"); await page.waitForTimeout(300);
  await say("add 2x10 curls");
  await page.locator("[data-pal-log]").last().click(); await page.waitForTimeout(500);
  check("a name you typed isn't replaced", (await page.inputValue("#log-title")) === "Guns");

  await page.click("#log-pal"); await page.waitForTimeout(300);
  await say("Plan a back day tomorrow");
  await page.locator("[data-pal-add]").last().click(); await page.waitForTimeout(300);
  await say("Call it Pull Day instead");
  await page.locator("[data-pal-add]").last().click(); await page.waitForTimeout(300);
  const st = await state(page);
  check("renamed: one plan, now Pull Day", st.settings.plans.length === 1 && st.settings.plans[0].title === "Pull Day", JSON.stringify(st.settings.plans.map((p) => p.title)));
  check("no console errors", errors.length === 0, errors.join(" || "));
  await context.close();
});
