/**
 * Settings -> Delete account (supabase/014_delete_account.sql): what it says,
 * the password check, photos first, then the account, then a fresh start.
 * Run with: npm test
 */
import { test } from "@playwright/test";
import { check, URL_, SCREENS } from "./support/harness.js";
import { makeDb, install, installMaps, sessionScript, ME } from "./support/supabase.js";

async function open(browser, { theme = "light", tweak = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const db = makeDb();
  db.profiles[0].settings = { theme, customEquipment: [] };
  db.logins = { ethan: "right-password" };
  db.photoFiles = ["w1-1.jpg", "w2-2.jpg"];
  if (tweak) tweak(db);
  await install(context, db); await installMaps(context, db);
  // signed in on the first open only: after deleting, the reload must stay signed out
  await context.addInitScript(`if (!sessionStorage.getItem("t_once")) { sessionStorage.setItem("t_once", "1"); ${sessionScript()} }`);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + e.message));
  await page.goto(URL_);
  await page.waitForTimeout(2800);
  return { context, page, db, errors };
}
const flat = (t) => t.replace(/\s+/g, " ").trim();
const openDelete = async (page) => {
  await page.click("#open-settings"); await page.waitForTimeout(300);
  await page.click("#delete-account-btn"); await page.waitForTimeout(500);
};

for (const theme of ["light", "dark"]) {
  test(`Delete account: says what goes, checks the password, then it's gone (${theme})`, async ({ browser }) => {
    const { context, page, db, errors } = await open(browser, { theme });
    const T = theme + ": ";
    await page.click("#open-settings"); await page.waitForTimeout(300);
    check(T + "Settings has Delete account, under Sign out", await page.locator("#delete-account-btn").isVisible());
    await page.click("#delete-account-btn"); await page.waitForTimeout(500);
    const text = flat(await page.innerText("#list-modal-body"));
    const mine = db.workouts.filter((w) => w.user_id === ME).length;
    check(T + "says whose account, how many workouts, and that it can't be undone",
      new RegExp("@ethan.*" + mine + " workouts?.*photos?.*friends.*can.t be undone", "i").test(text), text);
    await page.screenshot({ path: `${SCREENS}/delete-account-${theme}.png` });

    // nothing typed
    await page.click("#del-go"); await page.waitForTimeout(200);
    check(T + "no password: asks for it, nothing deleted", /Enter your password/.test(await page.innerText("#del-note")) && !db.deleted);
    // wrong password
    await page.fill("#del-password", "nope"); await page.click("#del-go"); await page.waitForTimeout(800);
    check(T + "wrong password: says so, nothing deleted, no photo touched", /password isn.t right/.test(await page.innerText("#del-note")) &&
      !db.deleted && db.photoFiles.length === 2);
    // Keep my account closes it
    await page.click("#del-cancel"); await page.waitForTimeout(300);
    check(T + "Keep my account: closed, still signed in", !(await page.locator("#list-modal-overlay.open").count()) && !db.deleted);

    // the real thing
    await page.click("#delete-account-btn"); await page.waitForTimeout(500);
    await page.fill("#del-password", "right-password");
    await Promise.all([page.waitForEvent("load"), page.press("#del-password", "Enter")]);
    check(T + "photos deleted first, then the account", !!db.deleted && db.deleted.photosLeft === 0, JSON.stringify(db.deleted));
    await page.waitForTimeout(2200);
    const local = await page.evaluate((me) => ({
      session: Object.keys(localStorage).filter((k) => /^sb-.*-auth-token$/.test(k)).length,
      mine: (JSON.parse(localStorage.getItem("gymsocial_v1") || "{}").workouts || []).filter((w) => w.userId === me).length
    }), ME);
    check(T + "this phone: signed out, nothing of the account left", local.session === 0 && local.mine === 0, JSON.stringify(local));
    check(T + "and it says so", /Your account was deleted/.test(await page.innerText("body")));
    await page.click("#open-settings"); await page.waitForTimeout(300);
    check(T + "Settings now offers Sign in again", await page.locator('#settings-screen [data-open-auth="signin"], [data-open-auth="signin"]').first().isVisible());
    check(T + "no page errors", errors.length === 0, errors.join(" | "));
    await context.close();
  });
}

test("Delete account: before 014 is run, nothing can be deleted", async ({ browser }) => {
  const { context, page, db, errors } = await open(browser, { tweak: (d) => { d.noDeleteSql = true; } });
  await openDelete(page);
  const text = flat(await page.innerText("#list-modal-body"));
  check("says it isn't available yet; no password box", /isn.t available just yet/.test(text) && (await page.locator("#del-password").count()) === 0, text);
  check("nothing deleted", !db.deleted && db.photoFiles.length === 2);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});

test("Delete account: when the database step fails, you're still signed in and can try again", async ({ browser }) => {
  const { context, page, db, errors } = await open(browser, { tweak: (d) => { d.failDelete = true; } });
  await openDelete(page);
  await page.fill("#del-password", "right-password"); await page.click("#del-go"); await page.waitForTimeout(4500);
  check("says it couldn't, button back", /Couldn.t delete your account/.test(await page.innerText("#del-note")) &&
    (await page.locator("#del-go").isEnabled()) && (await page.innerText("#del-go")) === "Delete my account");
  const signedIn = await page.evaluate(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)));
  check("still signed in", signedIn);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await context.close();
});
