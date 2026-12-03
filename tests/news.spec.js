/**
 * The one-time "What's new" message after an update (news.js): who sees it,
 * what it says, that its buttons go where they say, and that dismissing it
 * is permanent. Run with: npm test
 */
import { test } from "@playwright/test";
import { check, URL_, SCREENS } from "./support/harness.js";
import { makeDb, install, installMaps, sessionScript } from "./support/supabase.js";

const KEY = "gymsocial_news_v11_progress";
const flat = (t) => t.replace(/\s+/g, " ").trim();

async function open(browser, { signedIn = false, usedBefore = false, theme = "light", query = "" } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const db = makeDb();
  db.showNews = true;
  db.profiles[0].settings = { theme, customEquipment: [] };
  await install(context, db); await installMaps(context, db);
  if (signedIn) await context.addInitScript(sessionScript());
  if (usedBefore) await context.addInitScript(() => { if (!localStorage.getItem("gymsocial_sync_v1")) localStorage.setItem("gymsocial_sync_v1", "{}"); });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + e.message));
  await page.goto(URL_ + query);
  await page.waitForTimeout(signedIn ? 2800 : 1500);
  return { context, page, db, errors };
}
const showing = (page) => page.locator("#list-modal-overlay.open #news-ok").count().then((n) => n === 1);
const flag = (page, key = KEY) => page.evaluate((k) => localStorage.getItem(k), key);

test("What's new: someone new never sees it (they get the tour)", async ({ browser }) => {
  const { context, page, errors } = await open(browser);
  check("new: no message on a first-ever open", !(await showing(page)));
  check("new: and it is marked so it never shows later", (await flag(page)) === "1");
  await page.reload(); await page.waitForTimeout(1500);
  check("new: still nothing on the next open", !(await showing(page)));
  check("new: no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});

for (const theme of ["light", "dark"]) {
  test(`What's new: after the update, signed in (${theme})`, async ({ browser }) => {
    const { context, page, errors } = await open(browser, { signedIn: true, theme });
    const T = theme + ": ";
    check(T + "opens by itself", await showing(page) && (await page.innerText("#list-modal-title")) === "What’s new");
    const text = flat(await page.innerText("#list-modal-body"));
    check(T + "three things, each with how to use it",
      /See your progress at a glance.*Progress and goals.*last month, 3 months, year or all time.*drag along its chart/.test(text) &&
      /Abs, built in.*\+ Add Abs.*last time.s numbers, as a circuit.*under Abs/.test(text) &&
      /Spark follows the chat.*add abs after the back day.*updates that day.*names your workouts/.test(text), text);
    check(T + "Spark's face is there", await page.evaluate(() => { const i = document.querySelector(".news .spark-img"); return !!i && i.complete && i.naturalWidth > 0; }));
    await page.screenshot({ path: `${SCREENS}/news-${theme}.png` });
    await page.evaluate(() => { document.querySelector("#list-modal-overlay .modal-sheet").scrollTop = 9999; });
    await page.screenshot({ path: `${SCREENS}/news-${theme}-end.png` });

    // not dismissed yet: closing the app and reopening shows it again
    await page.reload(); await page.waitForTimeout(2800);
    check(T + "not dismissed: it shows again on the next open", await showing(page) && (await flag(page)) === null);

    await page.click("#news-ok"); await page.waitForTimeout(300);
    check(T + "Got it closes it", !(await page.locator("#list-modal-overlay.open").count()) && (await flag(page)) === "1");
    await page.reload(); await page.waitForTimeout(2800);
    check(T + "dismissed: never shown again", !(await showing(page)));
    // Settings -> What's new shows it again on purpose
    await page.click("#open-settings"); await page.waitForTimeout(300);
    await page.click("#open-news"); await page.waitForTimeout(400);
    check(T + "Settings can show it again", await showing(page));
    await page.click("#news-ok"); await page.waitForTimeout(300);
    check(T + "no page errors", errors.length === 0, errors.join(" | "));
    await context.close();
  });
}

test("What's new: the buttons go where they say", async ({ browser }) => {
  let { context, page, errors } = await open(browser, { signedIn: true });
  await page.click('[data-news-go="0"]'); await page.waitForTimeout(800);
  check("See my progress: Progress opens", (await page.locator("#screen-progress.active").count()) === 1 && (await flag(page)) === "1");
  await context.close();

  ({ context, page, errors } = await open(browser, { signedIn: true }));
  await page.click('[data-news-go="1"]'); await page.waitForTimeout(800);
  check("Add abs: the Log screen, with the ab sheet open", (await page.innerText("#list-modal-title")) === "Add abs" && (await flag(page)) === "1");
  await context.close();

  ({ context, page, errors } = await open(browser, { signedIn: true }));
  await page.click('[data-news-go="2"]'); await page.waitForTimeout(800);
  check("Try Spark: Spark opens", (await page.innerText("#list-modal-title")) === "Spark" && (await page.locator("#pal-input").count()) === 1 && (await flag(page)) === "1");
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});

test("What's new: signed out, closed with Close; waits for a link first", async ({ browser }) => {
  let { context, page, errors } = await open(browser, { usedBefore: true });
  check("someone who used the app before sees it", await showing(page));
  await page.click("#list-modal-close"); await page.waitForTimeout(300);
  check("the Close button also dismisses it for good", (await flag(page)) === "1");
  await page.reload(); await page.waitForTimeout(1500);
  check("not shown again", !(await showing(page)));
  await context.close();

  ({ context, page, errors } = await open(browser, { signedIn: true, query: "?recap=1" }));
  check("opened from a notification: that first, the news another time", !(await showing(page)) && (await flag(page)) === null);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});
