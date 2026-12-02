/**
 * Planned workouts: a workout for a day that hasn't happened yet.
 *
 * A plan is a mark on the Home calendar (a dashed ring), never something in
 * your log. Tap it to see what's planned, change it, move it to another day,
 * or Start it, which fills the log with it. Until you press Start a plan
 * changes nothing, so you can always log something else instead: a lift on
 * a day a run was planned is fine. Once a plan is started and saved, it's
 * done and the ring becomes the usual flame.
 *
 * Plans are made by hand (tap a future day, "Plan a workout") or by the
 * workout pal (pal.js). They're kept in your settings, so they sync to your
 * other phones with nothing new in the database. Plans are private: friends
 * only ever see what you actually log.
 */
import {
  calendarDate, closeListSheet, esc, findExercise, metricOf, openConfirm, openListSheet, persist,
  showToast, state, summarizeSets
} from "./core.js";
import { renderHome } from "./home.js";
import { openEditPlan, startPlan } from "./log.js";

var KEEP_DAYS = 60;        // plans further back than this are tidied away

export function allPlans() {
  return state.settings.plans || (state.settings.plans = []);
}

export function planById(id) {
  return allPlans().filter(function (p) { return p.id === id; })[0] || null;
}

/* "2026-12-03" -> a Date at noon that day (noon: no time zone can tip it into
   the day before or after). */
export function planDate(p) {
  var b = String(p.date || "").split("-").map(Number);
  return new Date(b[0], (b[1] || 1) - 1, b[2] || 1, 12);
}

/* The calendar's day key ("2026-11-3", month counted from 0). */
export function planKey(p) {
  var d = planDate(p);
  return d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate();
}

export function plansForKey(key) {
  return allPlans().filter(function (p) { return planKey(p) === key; });
}

/* Days with something still to do: day key -> true. */
export function pendingPlanKeys() {
  var out = {};
  allPlans().forEach(function (p) { if (!p.doneId) out[planKey(p)] = true; });
  return out;
}

/* "3 exercises" / "Run · 3 mi · 27:00" */
export function planSummary(p) {
  var n = (p.exercises || []).length;
  if (n === 1 && metricOf(p.exercises[0]) === "cardio") return blockLine(p.exercises[0]);
  return n + (n === 1 ? " exercise" : " exercises");
}

function blockLine(blk) {
  var ex = findExercise(blk.exerciseId);
  var name = ex ? ex.name : "Exercise";
  var sets = summarizeSets(blk.sets || [], metricOf(blk), blk.equipment, name);
  if (metricOf(blk) === "cardio") return sets || name;
  return name + (blk.equipment ? " (" + blk.equipment + ")" : "") + (sets ? " · " + sets : "");
}

export function markPlanDone(planId, workoutId) {
  var p = planById(planId);
  if (!p) return;
  p.doneId = workoutId;
  persist();
}

/* Adds plans. From Spark (update true), one that says it replaces a plan
   ("replaces": the title of the plan it updates) takes that plan's place
   when it's on the same day and not done yet; so does one with the same
   title on that day. Returns how many it replaced. */
export function addPlans(list, update) {
  var replaced = 0;
  list.forEach(function (p) {
    var names = !update ? [] : [p.replaces, p.title].filter(Boolean).map(function (t) { return String(t).toLowerCase(); });
    var before = allPlans().length;
    state.settings.plans = allPlans().filter(function (old) {
      return old.doneId || old.date !== p.date || names.indexOf(String(old.title || "").toLowerCase()) === -1;
    });
    replaced += before - allPlans().length;
    var copy = {};
    Object.keys(p).forEach(function (k) { if (k !== "replaces") copy[k] = p[k]; });
    allPlans().push(copy);
  });
  persist();
  renderHome();
  return replaced;
}

export function deletePlan(id) {
  state.settings.plans = allPlans().filter(function (p) { return p.id !== id; });
  persist();
  renderHome();
}

/* A blank plan for a day, made by hand. */
export function newPlan(dateStr) {
  openEditPlan({ id: null, date: dateStr, title: "", kind: "lift", exercises: [], source: "you" });
}

var SPARK = '<img class="spark-img is-xs" src="spark.svg" alt="" width="120" height="120">';

/* What's planned, with Start / Edit / Move / Delete. */
export function openPlan(id) {
  var p = planById(id);
  if (!p) return;
  var done = !!p.doneId;
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var missed = !done && planDate(p) < today;
  var html = '<div class="plan-view">' +
    '<div class="plan-when">' + esc(calendarDate(planDate(p).toISOString())) +
      (done ? ' <span class="plan-tag is-done">Done</span>'
        : missed ? ' <span class="plan-tag is-missed">Missed</span>'
        : ' <span class="plan-tag">Planned</span>') +
      (p.source === "ai" ? ' <span class="plan-tag is-ai">' + SPARK + ' From your pal</span>' : '') +
    '</div>' +
    '<div class="plan-title">' + esc(p.title || "Workout") + '</div>' +
    (p.note ? '<p class="plan-note">' + esc(p.note) + '</p>' : '') +
    '<div class="plan-list">' + (p.exercises || []).map(function (blk) {
      return '<div class="plan-ex">' + esc(blockLine(blk)) + '</div>';
    }).join("") + '</div>' +
    (done
      ? '<p class="setting-help">You logged this one. It&rsquo;s in your workouts like any other.</p>'
      : '<button class="btn btn-primary btn-block" id="plan-start">Start this workout</button>' +
        '<p class="setting-help plan-start-help">Fills in your log with it. Change anything before you save.</p>' +
        '<div class="plan-actions">' +
          '<button class="btn btn-ghost" id="plan-edit">Edit</button>' +
          '<label class="btn btn-ghost plan-move">Move<input type="date" id="plan-move" value="' + esc(p.date) + '" aria-label="Move to another day"></label>' +
        '</div>') +
    '<button class="btn-danger-text plan-delete" id="plan-delete">Delete this plan</button>' +
  '</div>';
  var el = openListSheet("Plan", html);
  var on = function (sel, ev, fn) { var b = el.querySelector(sel); if (b) b.addEventListener(ev, fn); };
  on("#plan-start", "click", function () { closeListSheet(); startPlan(p); });
  on("#plan-edit", "click", function () { closeListSheet(); openEditPlan(p); });
  on("#plan-move", "change", function (e) {
    if (!e.target.value) return;
    p.date = e.target.value;
    persist();
    renderHome();
    showToast("Moved to " + calendarDate(planDate(p).toISOString()) + ".");
    openPlan(p.id);
  });
  on("#plan-delete", "click", function () {
    openConfirm({
      title: "Delete this plan?",
      body: "“" + (p.title || "Workout") + "” comes off your calendar." + (done ? " The workout you logged stays." : ""),
      confirmLabel: "Delete",
      onConfirm: function () { closeListSheet(); deletePlan(p.id); showToast("Plan deleted."); }
    });
  });
}

/* ----------------------------- startup ----------------------------- */

export function startPlans() {
  var cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
  var before = allPlans().length;
  state.settings.plans = allPlans().filter(function (p) { return planDate(p) >= cutoff; });
  if (state.settings.plans.length !== before) persist();
}
