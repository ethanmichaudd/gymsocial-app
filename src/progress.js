/**
 * Progress: how your training is going, without having to go looking.
 *
 *   - one time range for the whole screen (1M / 3M / 1Y / All)
 *   - an overview: workouts, weight lifted, new PRs, cardio distance, each
 *     against the period before, and workouts per week (or month) as bars,
 *     with your weekly goal as a line
 *   - your goals (goals.js)
 *   - new PRs in that range
 *   - every exercise you trained, by body part, each with a small trend line,
 *     where it is now and how much it moved
 *
 * Each piece of equipment is its own line: curls with dumbbells and curls on
 * a cable machine aren't the same weights, so they never share a chart.
 *
 * Tap an exercise (or a PR) for its own sheet: best, estimated 1RM, change,
 * a chart you can drag along (the number up top follows your finger), what
 * to chart (top set, 1RM, volume; reps or hold time for abs; distance, pace
 * or time for cardio) and your last session.
 */

import {
  calendarDate, closeListSheet, defaultUnit, esc, findExercise, formatDuration, metricOf, MONTHS, myWorkouts, openListSheet,
  persist, sessionVolume, state, summarizeSets
} from "./core.js";
import { estimate1RM, renderGoals, weightText } from "./goals.js";
import { activityProfile } from "./cardio.js";

var KG_PER_LB = 0.45359237;
var DAY = 864e5;

/* Kept for log.js, which clears the choice when a workout is deleted. */
var selectedExerciseId = null;
export function setSelectedExerciseId(v) { selectedExerciseId = v; return v; }

/* ----------------------------- time range ----------------------------- */

var RANGES = [
  { key: "1m", label: "1M", days: 30, name: "the last month" },
  { key: "3m", label: "3M", days: 91, name: "the last 3 months" },
  { key: "1y", label: "1Y", days: 365, name: "the last year" },
  { key: "all", label: "All", days: null, name: "all time" }
];
var RANGE_KEY = "gymsocial_progress_range";
var rangeKey = "3m";
try { var savedRange = localStorage.getItem(RANGE_KEY); if (savedRange) rangeKey = savedRange; } catch (e) { /* no storage */ }

function range() {
  return RANGES.filter(function (r) { return r.key === rangeKey; })[0] || RANGES[1];
}
function setRange(k) {
  rangeKey = k;
  try { localStorage.setItem(RANGE_KEY, k); } catch (e) { /* no storage */ }
}
/* [start, end) of the range, and of the same length just before it. */
function window_() {
  var r = range(), now = Date.now();
  if (!r.days) return { start: 0, end: Infinity, prevStart: null, prevEnd: null };
  var start = now - r.days * DAY;
  return { start: start, end: Infinity, prevStart: start - r.days * DAY, prevEnd: start };
}
function inRange(iso, w) { var t = new Date(iso).getTime(); return t >= w.start && t < w.end; }

/* ----------------------------- body parts ----------------------------- */

var GROUP_NAMES = { chest: "Chest", back: "Back", legs: "Legs", shoulders: "Shoulders", arms: "Arms", abs: "Abs", cardio: "Cardio", other: "Other" };
var GROUP_ORDER = ["chest", "back", "legs", "shoulders", "arms", "abs", "cardio", "other"];
// first match wins: "leg curl" is legs, "leg raise" is abs, "overhead tricep extension" is arms
var GROUP_RULES = [
  ["abs", /crunch|plank|sit[- ]?ups?\b|leg raise|knee raise|\babs?\b|ab wheel|rollout|russian twist|hollow|\bv[- ]?ups?\b|dead ?bug|mountain climber|oblique|wood ?chop|bicycle|flutter|toes to bar|l-sit|pallof|\bcore\b|jackknife|scissor kick|heel tap/],
  ["legs", /squat|deadlift|lunge|leg (press|extension|curl)|hamstring|calf|calves|glute|hip thrust|step-?ups?\b|\brdl\b|romanian|good morning|adductor|abductor/],
  ["shoulders", /lateral raise|front raise|rear delt|face pull|upright row|arnold|shrug/],
  ["arms", /curl|tricep|pushdown|skull|kickback|hammer|preacher/],
  ["chest", /bench|chest|\bfly\b|flye|flys|push-?ups?\b|\bdips?\b|\bpec|incline|decline/],
  ["back", /\brows?\b|pull-?ups?\b|pulldown|\blat\b|lats\b|chin-?ups?\b|back extension|pullover/],
  ["shoulders", /overhead|shoulder|military|\bpress\b/]
];
export function muscleGroup(exObj) {
  if (!exObj) return "other";
  if (exObj.metric === "cardio" || exObj.category === "cardio") return "cardio";
  // a body part you chose (or one known for sure) wins over guessing from the name
  if (exObj.category === "core") return "abs";
  if (exObj.category === "misc") return "other";
  if (PICKABLE.indexOf(exObj.category) !== -1) return exObj.category;
  var n = String(exObj.name || "").toLowerCase();
  for (var i = 0; i < GROUP_RULES.length; i++) if (GROUP_RULES[i][1].test(n)) return GROUP_RULES[i][0];
  return "other";
}

/* Changing it: "core" is what abs have always been stored as, and "misc" is
   an Other you chose (plain "other" means "not set, guess from the name"). */
var PICKABLE = ["chest", "back", "legs", "shoulders", "arms"];
export var BODY_PARTS = ["chest", "back", "legs", "shoulders", "arms", "abs", "other"];
export function bodyPartName(g) { return GROUP_NAMES[g] || "Other"; }
export function setBodyPart(exObj, g) {
  exObj.category = g === "abs" ? "core" : g === "other" ? "misc" : g;
}

/* A sheet to pick an exercise's body part. done() runs after it's saved. */
export function openBodyPartPicker(exObj, done) {
  if (!exObj || exObj.metric === "cardio") return;
  var now = muscleGroup(exObj);
  var el = openListSheet(exObj.name, '<p class="setting-help" style="margin-top:0">Body part. It sorts this exercise on Progress' +
      ' and, for Abs, sets it up for ab work (reps or a hold, weight only if you add it).</p>' +
    '<div class="menu-list">' + BODY_PARTS.map(function (g) {
      return '<button class="menu-row' + (g === now ? " is-current" : "") + '" data-body-part="' + g + '">' + esc(GROUP_NAMES[g]) +
        (g === now ? ' <span class="menu-check" aria-label="current">&#10003;</span>' : '') + '</button>';
    }).join("") + '</div>');
  el.querySelectorAll("[data-body-part]").forEach(function (b) {
    b.addEventListener("click", function () {
      setBodyPart(exObj, b.getAttribute("data-body-part"));
      persist();
      if (done) done(); else closeListSheet();
    });
  });
}

/* ----------------------------- numbers per session ----------------------------- */

function toUnit(w, setUnit, unit) {
  var from = setUnit === "kg" ? "kg" : "lb";
  if (from === unit) return w;
  return unit === "kg" ? w * KG_PER_LB : w / KG_PER_LB;
}
function volumeIn(blocks, unit) {
  var v = sessionVolume(blocks);
  return unit === "kg" ? v.kg + v.lb * KG_PER_LB : v.lb + v.kg / KG_PER_LB;
}
function round1(v) { return Math.round(v * 10) / 10; }

/* One session of one exercise -> the numbers worth charting. */
function sessionNumbers(blk, metric, unit, distUnit) {
  var o = {};
  if (metric === "cardio" || metric === "distance") {
    var dist = 0, secs = 0, hasD = false;
    blk.sets.forEach(function (s) {
      if (s.distance != null) { dist += convertDist(s.distance, s.distUnit || "mi", distUnit); hasD = true; }
      if (s.seconds) secs += s.seconds;
    });
    if (hasD) o.dist = Math.round(dist * 100) / 100;
    if (secs) o.time = secs;
    if (hasD && dist > 0 && secs) o.pace = secs / dist;
    return o;
  }
  if (metric === "time") {
    blk.sets.forEach(function (s) { if (s.seconds && (o.hold == null || s.seconds > o.hold)) o.hold = s.seconds; });
    return o;
  }
  var reps = 0;
  blk.sets.forEach(function (s) {
    if (s.reps) { reps += s.reps; if (o.bestReps == null || s.reps > o.bestReps) o.bestReps = s.reps; }
    if (s.weight > 0) {
      var w = toUnit(s.weight, s.unit, unit);
      if (o.top == null || w > o.top || (w === o.top && (s.reps || 0) > (o.topReps || 0))) { o.top = w; o.topReps = s.reps || null; }
      var e = estimate1RM(w, s.reps);
      if (e != null && (o.e1rm == null || e > o.e1rm)) o.e1rm = e;
    }
  });
  if (reps) o.totalReps = reps;
  var vol = volumeIn([blk], unit);
  if (vol > 0) o.vol = vol;
  return o;
}

var DIST_TO_MI = { mi: 1, km: 0.621371, m: 0.000621371 };
function convertDist(v, from, to) {
  if (from === to) return v;
  return v * (DIST_TO_MI[from] || 1) / (DIST_TO_MI[to] || 1);
}

/* What can be charted for each kind of exercise, the first is the main one.
   better: which way is good (pace goes down). */
function measuresFor(kind, s) {
  var u = s.unit, du = s.distUnit;
  // a set's weight as logged (37.5 stays 37.5); estimates and totals whole
  var w = function (v) { return (Math.round(v * 10) / 10) + " " + u; };
  var whole = function (v) { return weightText(v, u); };
  if (kind === "weighted") return [
    { key: "top", label: "Top set", fmt: w, delta: w, better: 1 },
    { key: "e1rm", label: "Est. 1RM", fmt: whole, delta: whole, better: 1 },
    { key: "vol", label: "Volume", fmt: function (v) { return compact(v) + " " + u; }, delta: function (v) { return compact(v) + " " + u; }, better: 1 }
  ];
  if (kind === "bodyweight") return [
    { key: "bestReps", label: "Best set", fmt: function (v) { return v + " reps"; }, delta: function (v) { return v + " reps"; }, better: 1 },
    { key: "totalReps", label: "Total reps", fmt: function (v) { return v + " reps"; }, delta: function (v) { return v + " reps"; }, better: 1 }
  ];
  if (kind === "time") return [
    { key: "hold", label: "Longest hold", fmt: formatDuration, delta: formatDuration, better: 1 }
  ];
  var list = [];
  if (s.has.dist) list.push({ key: "dist", label: "Distance", fmt: function (v) { return distText(v, du); }, delta: function (v) { return distText(v, du); }, better: 1 });
  if (s.has.pace && activityProfile(s.name).rate === "pace") list.push({ key: "pace", label: "Pace", fmt: function (v) { return paceText(v, du); }, delta: function (v) { return paceText(v, du).replace(/ \/.*/, ""); }, better: -1 });
  if (s.has.time) list.push({ key: "time", label: "Time", fmt: formatDuration, delta: formatDuration, better: 1 });
  return list;
}

function distText(v, u) { return (u === "m" ? Math.round(v).toLocaleString() : Math.round(v * 100) / 100) + " " + u; }
function paceText(secPerUnit, u) {
  var s = Math.round(secPerUnit);
  return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60) + " /" + u;
}
function compact(v) {
  if (v >= 1e6) return Math.round(v / 1e5) / 10 + "M";
  if (v >= 1e4) return Math.round(v / 1e3) + "k";
  if (v >= 1e3) return Math.round(v / 100) / 10 + "k";
  return String(Math.round(v));
}

/* Every exercise you've logged: its sessions, oldest first, with their numbers. */
function buildSeries() {
  var unit = defaultUnit();
  var mine = myWorkouts().slice().sort(function (a, b) { return new Date(a.performedAt) - new Date(b.performedAt); });
  var out = {};
  mine.forEach(function (wk) {
    wk.exercises.forEach(function (blk) {
      var metric = metricOf(blk);
      var ex = findExercise(blk.exerciseId);
      if (!ex) return;
      // one line per exercise, way of measuring it, and equipment
      var equip = metric === "cardio" || metric === "distance" ? null : (blk.equipment || null);
      var key = blk.exerciseId + "|" + metric + "|" + (equip || "");
      var s = out[key];
      if (!s) {
        var firstD = (blk.sets.filter(function (x) { return x.distance != null; })[0] || {}).distUnit;
        s = out[key] = { key: key, exerciseId: blk.exerciseId, name: ex.name, equipment: equip, metric: metric, group: muscleGroup(ex),
          unit: unit, distUnit: firstD || (unit === "kg" ? "km" : "mi"), points: [], has: {} };
      }
      var n = sessionNumbers(blk, metric, unit, s.distUnit);
      if (!Object.keys(n).length) return;
      Object.keys(n).forEach(function (k) { s.has[k] = true; });
      s.points.push({ date: wk.performedAt, n: n, blk: blk, wk: wk });
    });
  });
  Object.keys(out).forEach(function (k) {
    var s = out[k];
    if (!s.points.length) { delete out[k]; return; }
    s.kind = s.metric === "cardio" || s.metric === "distance" ? "cardio" : s.metric === "time" ? "time" : s.has.top ? "weighted" : "bodyweight";
    s.measures = measuresFor(s.kind, s);
    if (!s.measures.length) delete out[k];
  });
  return out;
}

function valuesOf(s, m, w) {
  return s.points.filter(function (p) { return p.n[m.key] != null && (!w || inRange(p.date, w)); })
    .map(function (p) { return { date: p.date, v: p.n[m.key], p: p }; });
}

/* A new best: better than every earlier session of it. The first ever doesn't count. */
function prsOf(s) {
  var m = s.measures[0];
  if (s.kind === "cardio" && m.key !== "dist") return [];
  var best = null, out = [];
  s.points.forEach(function (p) {
    var v = p.n[m.key];
    if (v == null) return;
    if (best != null && v > best + 1e-9) out.push({ s: s, m: m, date: p.date, v: v, gain: v - best });
    if (best == null || v > best) best = v;
  });
  return out;
}

/* ----------------------------- the screen ----------------------------- */

var groupFilter = "all";
var progressQuery = "";

export function renderProgress() {
  renderGoals();
  var series = buildSeries();
  var w = window_();
  renderRangeSwitch();
  renderOverview(series, w);
  renderPRs(series, w);
  renderExercises(series, w);
}

function renderRangeSwitch() {
  var el = document.getElementById("progress-range");
  el.innerHTML = RANGES.map(function (r) {
    return '<button class="seg-btn' + (r.key === range().key ? " selected" : "") + '" data-range="' + r.key + '">' + r.label + '</button>';
  }).join("");
  el.querySelectorAll("[data-range]").forEach(function (b) {
    b.addEventListener("click", function () { setRange(b.getAttribute("data-range")); renderProgress(); });
  });
}

function deltaHtml(now, before, fmt, better) {
  if (before == null) return "";
  var d = now - before;
  if (Math.abs(d) < 1e-9) return '<span class="delta is-flat">same as before</span>';
  var good = d * (better || 1) > 0;
  return '<span class="delta ' + (good ? "is-up" : "is-down") + '">' + (d > 0 ? "&#9650; " : "&#9660; ") + esc(fmt(Math.abs(d))) + '</span>';
}

function renderOverview(series, w) {
  var el = document.getElementById("progress-overview");
  var unit = defaultUnit();
  var all = myWorkouts();
  if (!all.length) {
    el.innerHTML = '<div class="card empty-state">Log a workout to start seeing your progress here.</div>';
    return;
  }
  var stats = function (from, to) {
    var list = all.filter(function (wk) { var t = new Date(wk.performedAt).getTime(); return t >= from && t < to; });
    var vol = 0, dist = 0, distUnit = unit === "kg" ? "km" : "mi";
    list.forEach(function (wk) {
      vol += volumeIn(wk.exercises, unit);
      wk.exercises.forEach(function (b) {
        if (metricOf(b) !== "cardio") return;
        b.sets.forEach(function (s) { if (s.distance != null && s.distUnit !== "m") dist += convertDist(s.distance, s.distUnit || "mi", distUnit); });
      });
    });
    var prs = 0;
    Object.keys(series).forEach(function (k) {
      prs += prsOf(series[k]).filter(function (p) { var t = new Date(p.date).getTime(); return t >= from && t < to; }).length;
    });
    return { workouts: list.length, vol: vol, dist: dist, distUnit: distUnit, prs: prs };
  };
  var now = stats(w.start, w.end);
  var before = w.prevStart != null ? stats(w.prevStart, w.prevEnd) : null;
  if (before && !before.workouts) before = null;           // nothing before to compare with
  var tiles = [
    { label: now.workouts === 1 ? "Workout" : "Workouts", value: String(now.workouts), d: before && deltaHtml(now.workouts, before.workouts, String) },
    { label: "Lifted", value: compact(now.vol) + " " + unit, d: before && deltaHtml(now.vol, before.vol, function (v) { return compact(v) + " " + unit; }) },
    { label: now.prs === 1 ? "New PR" : "New PRs", value: String(now.prs), d: "" }
  ];
  if (now.dist > 0 || (before && before.dist > 0)) {
    tiles.push({ label: "Cardio", value: distText(now.dist, now.distUnit), d: before && deltaHtml(now.dist, before.dist, function (v) { return distText(v, now.distUnit); }) });
  }
  el.innerHTML = '<div class="card progress-overview">' +
    '<div class="ov-tiles is-' + tiles.length + '">' + tiles.map(function (t) {
      return '<div class="ov-tile"><div class="ov-value num">' + esc(t.value) + '</div><div class="ov-label">' + esc(t.label) + '</div>' +
        (t.d ? '<div class="ov-delta">' + t.d + '</div>' : '') + '</div>';
    }).join("") + '</div>' +
    (before ? '<p class="ov-vs">Compared with the ' + esc(range().days === 30 ? "month" : range().days === 365 ? "year" : "3 months") + ' before.</p>' : '') +
    '<div class="ov-chart"><div class="ov-readout" id="ov-readout" aria-live="polite"></div><svg id="ov-bars" viewBox="0 0 320 110" role="img"></svg></div>' +
  '</div>';
  drawBars(all, w);
}

/* Workouts per week (per month for a year or more), your weekly goal as a dashed line. */
function drawBars(all, w) {
  var svg = document.getElementById("ov-bars");
  var readout = document.getElementById("ov-readout");
  var monthly = !range().days || range().days > 120;
  var buckets = [];
  var start = w.start || Math.min.apply(null, all.map(function (wk) { return new Date(wk.performedAt).getTime(); }));
  var d = new Date(start);
  if (monthly) { d = new Date(d.getFullYear(), d.getMonth(), 1); }
  else { d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); }   // Mondays
  var end = Date.now();
  while (d.getTime() <= end && buckets.length < 60) {
    var next = monthly ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7);
    buckets.push({ from: d.getTime(), to: next.getTime(), n: 0,
      label: monthly ? MONTHS[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? " " + d.getFullYear() : "") : "Week of " + MONTHS[d.getMonth()] + " " + d.getDate() });
    d = next;
  }
  if (monthly && buckets.length > 13 && range().days) buckets = buckets.slice(-13);
  all.forEach(function (wk) {
    var t = new Date(wk.performedAt).getTime();
    buckets.forEach(function (b) { if (t >= b.from && t < b.to) b.n++; });
  });
  var goal = !monthly && state.settings.streakMode === "weekly" ? Number(state.settings.weeklyGoal) || null : null;
  var W = 320, H = 110, padT = 8, padB = 18;
  var max = Math.max(goal || 0, 1, Math.max.apply(null, buckets.map(function (b) { return b.n; })));
  var slot = W / buckets.length, bw = Math.max(3, Math.min(26, slot * 0.62));
  var y = function (v) { return padT + (1 - v / max) * (H - padT - padB); };
  var ns = "http://www.w3.org/2000/svg";
  var mk = function (tag, a) { var n = document.createElementNS(ns, tag); for (var k in a) n.setAttribute(k, a[k]); return n; };
  svg.innerHTML = "";
  svg.setAttribute("aria-label", (monthly ? "Workouts per month" : "Workouts per week") + ": " + buckets.map(function (b) { return b.label + " " + b.n; }).join(", "));
  svg.appendChild(mk("line", { x1: 0, x2: W, y1: H - padB, y2: H - padB, stroke: "var(--border)", "stroke-width": 1 }));
  var bars = buckets.map(function (b, i) {
    var cx = slot * i + slot / 2;
    var h = Math.max(b.n ? 3 : 0, (H - padB) - y(b.n));
    var r = mk("rect", { x: cx - bw / 2, y: H - padB - h, width: bw, height: h, rx: Math.min(4, bw / 2),
      fill: goal && b.n >= goal ? "var(--accent)" : "color-mix(in srgb, var(--accent) 45%, var(--surface))" });
    svg.appendChild(r);
    return { el: r, cx: cx, b: b };
  });
  if (goal) {
    svg.appendChild(mk("line", { x1: 0, x2: W, y1: y(goal), y2: y(goal), stroke: "var(--text-faint)", "stroke-width": 1, "stroke-dasharray": "4 4" }));
    var gl = mk("text", { x: W, y: y(goal) - 4, "text-anchor": "end", fill: "var(--text-faint)", "font-size": "9" });
    gl.textContent = "goal " + goal;
    svg.appendChild(gl);
  }
  [0, buckets.length - 1].forEach(function (i, j) {
    if (j === 1 && i === 0) return;
    var t = mk("text", { x: j ? W : 0, y: H - 4, "text-anchor": j ? "end" : "start", fill: "var(--text-faint)", "font-size": "9" });
    t.textContent = buckets[i].label.replace("Week of ", "");
    svg.appendChild(t);
  });
  var pick = function (i) {
    bars.forEach(function (x, k) { x.el.setAttribute("opacity", k === i ? "1" : "0.55"); });
    var b = bars[i].b;
    readout.innerHTML = '<b class="num">' + b.n + '</b> ' + (b.n === 1 ? "workout" : "workouts") + ' <span>' + esc(b.label) + '</span>';
  };
  var unpick = function () {
    bars.forEach(function (x) { x.el.setAttribute("opacity", "1"); });
    var total = buckets.reduce(function (n, b) { return n + b.n; }, 0);
    var avg = total / buckets.length;
    readout.innerHTML = '<b class="num">' + round1(avg) + '</b> ' + (monthly ? "a month" : "a week") + ' <span>on average</span>';
  };
  unpick();
  follow(svg, function (relX) { pick(Math.max(0, Math.min(bars.length - 1, Math.floor(relX / slot)))); }, unpick, W);
}

/* Finger (or mouse) along a chart: calls at(x in chart units) as it moves.
   A finger lifting leaves its pick showing, to read; a mouse leaving the
   chart calls done(). */
function follow(svg, at, done, W) {
  var rel = function (e) { var r = svg.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * W; };
  var down = false;
  svg.addEventListener("pointerdown", function (e) { down = true; at(rel(e)); });
  svg.addEventListener("pointermove", function (e) { if (down || e.pointerType === "mouse") at(rel(e)); });
  svg.addEventListener("pointerup", function () { down = false; });
  svg.addEventListener("pointercancel", function () { down = false; });
  svg.addEventListener("pointerleave", function (e) { down = false; if (e.pointerType === "mouse" && done) done(); });
}

function renderPRs(series, w) {
  var el = document.getElementById("progress-prs");
  var list = [];
  Object.keys(series).forEach(function (k) { list = list.concat(prsOf(series[k]).filter(function (p) { return inRange(p.date, w); })); });
  list.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
  // one per exercise: its newest
  var seen = {};
  list = list.filter(function (p) { if (seen[p.s.key]) return false; seen[p.s.key] = true; return true; }).slice(0, 5);
  if (!list.length) { el.innerHTML = ""; return; }
  el.innerHTML = '<div class="section-head"><h2>New PRs</h2></div>' +
    '<div class="card pr-list">' + list.map(function (p) {
      return '<button class="pr-row" data-open-ex="' + esc(p.s.key) + '">' +
        '<span class="pr-medal" aria-hidden="true">&#127942;</span>' +
        '<span class="pr-main"><strong>' + esc(p.s.name) + '</strong><span>' + (p.s.equipment ? esc(p.s.equipment) + ' &middot; ' : '') + esc(shortDay(p.date)) + '</span></span>' +
        '<span class="pr-val"><b class="num">' + esc(p.m.fmt(p.v)) + '</b><span class="delta is-up">&#9650; ' + esc(p.m.delta(p.gain)) + '</span></span>' +
      '</button>';
    }).join("") + '</div>';
  wireOpeners(el, series);
}

function shortDay(iso) {
  var d = new Date(iso);
  return MONTHS[d.getMonth()] + " " + d.getDate() + (d.getFullYear() !== new Date().getFullYear() ? ", " + d.getFullYear() : "");
}

function renderExercises(series, w) {
  var groupsEl = document.getElementById("progress-groups");
  var bodyEl = document.getElementById("progress-body");
  var keys = Object.keys(series).filter(function (k) { return valuesOf(series[k], series[k].measures[0], w).length; });
  if (!keys.length) {
    groupsEl.innerHTML = "";
    bodyEl.innerHTML = '<div class="empty-state">' + (Object.keys(series).length
      ? "Nothing logged in " + esc(range().name) + ". Try a longer range."
      : "Log a workout to see each exercise here.") + '</div>';
    return;
  }
  var present = GROUP_ORDER.filter(function (g) { return keys.some(function (k) { return series[k].group === g; }); });
  if (groupFilter !== "all" && present.indexOf(groupFilter) === -1) groupFilter = "all";
  groupsEl.innerHTML = present.length > 1 ? ["all"].concat(present).map(function (g) {
    return '<button class="group-chip' + (g === groupFilter ? " is-on" : "") + '" data-group="' + g + '">' + (g === "all" ? "All" : GROUP_NAMES[g]) + '</button>';
  }).join("") : "";
  groupsEl.querySelectorAll("[data-group]").forEach(function (b) {
    b.addEventListener("click", function () { groupFilter = b.getAttribute("data-group"); renderProgress(); });
  });

  var q = progressQuery.trim().toLowerCase();
  var shown = keys.filter(function (k) {
    return (groupFilter === "all" || series[k].group === groupFilter) && (!q || (series[k].name + " " + (series[k].equipment || "")).toLowerCase().indexOf(q) !== -1);
  });
  // most trained first, then most recent
  shown.sort(function (a, b) {
    var va = valuesOf(series[a], series[a].measures[0], w), vb = valuesOf(series[b], series[b].measures[0], w);
    return vb.length - va.length || new Date(vb[vb.length - 1].date) - new Date(va[va.length - 1].date);
  });
  if (!shown.length) {
    bodyEl.innerHTML = '<div class="empty-state" style="padding:14px 2px;">Nothing ' + (q ? "matches &ldquo;" + esc(progressQuery.trim()) + "&rdquo;" : "here") + '.</div>';
    return;
  }
  bodyEl.innerHTML = '<div class="card ex-list">' + shown.map(function (k) {
    var s = series[k], m = s.measures[0];
    var vals = valuesOf(s, m, w);
    var last = vals[vals.length - 1];
    var n = vals.length;
    return '<button class="ex-row" data-open-ex="' + esc(k) + '">' +
      '<span class="ex-main"><strong>' + esc(s.name) + '</strong><span>' + (s.equipment ? '<i class="ex-equip">' + esc(s.equipment) + '</i> ' : '') +
        n + (n === 1 ? " session" : " sessions") + ' &middot; ' + esc(shortDay(last.date)) + '</span></span>' +
      sparkline(vals) +
      '<span class="ex-val"><b class="num">' + esc(m.fmt(last.v)) + '</b>' + (n > 1 ? deltaHtml(last.v, vals[0].v, m.delta, m.better) : '') + '</span>' +
    '</button>';
  }).join("") + '</div>';
  wireOpeners(bodyEl, series);
}

function sparkline(vals) {
  if (vals.length < 2) return '<span class="ex-spark"></span>';
  var pts = vals.slice(-16);
  var W = 64, H = 26;
  var lo = Math.min.apply(null, pts.map(function (p) { return p.v; })), hi = Math.max.apply(null, pts.map(function (p) { return p.v; }));
  if (hi === lo) { hi += 1; lo -= 1; }
  var line = pts.map(function (p, i) {
    return (2 + (i / (pts.length - 1)) * (W - 4)).toFixed(1) + "," + (2 + (1 - (p.v - lo) / (hi - lo)) * (H - 4)).toFixed(1);
  }).join(" ");
  return '<svg class="ex-spark" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><polyline points="' + line +
    '" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function wireOpeners(el, series) {
  el.querySelectorAll("[data-open-ex]").forEach(function (b) {
    b.addEventListener("click", function () { openExercise(b.getAttribute("data-open-ex"), series); });
  });
}

/* ----------------------------- one exercise ----------------------------- */

var measureByKey = {};          // series key -> chosen measure

function openExercise(key, series) {
  series = series || buildSeries();
  var s = series[key];
  if (!s) return;
  selectedExerciseId = key;
  var mKey = measureByKey[key];
  var m = s.measures.filter(function (x) { return x.key === mKey; })[0] || s.measures[0];
  var w = window_();
  var vals = valuesOf(s, m, w);
  var allVals = valuesOf(s, s.measures[0], null);
  var main = s.measures[0];
  var bestAll = allVals.reduce(function (b, x) { return b == null || x.v * main.better > b.v * main.better ? x : b; }, null);
  var tiles = [{ label: "Best", value: main.fmt(bestAll.v), sub: shortDay(bestAll.date) }];
  if (s.kind === "weighted") {
    var e = valuesOf(s, s.measures[1], null).reduce(function (b, x) { return b == null || x.v > b.v ? x : b; }, null);
    if (e) tiles.push({ label: "Est. 1RM", value: s.measures[1].fmt(e.v), sub: "best set" });
  }
  tiles.push({ label: allVals.length === 1 ? "Session" : "Sessions", value: String(allVals.length), sub: "since " + shortDay(allVals[0].date) });
  var mainVals = valuesOf(s, main, w);
  var change = mainVals.length > 1 ? deltaHtml(mainVals[mainVals.length - 1].v, mainVals[0].v, main.delta, main.better) : "";

  var lastP = s.points[s.points.length - 1];
  // the same exercise on other equipment, to switch between
  var siblings = Object.keys(series).filter(function (k) {
    return series[k].exerciseId === s.exerciseId && series[k].metric === s.metric;
  }).sort(function (a, b) { return series[b].points.length - series[a].points.length; });
  var lastLine = summarizeSets(lastP.blk.sets, s.metric, lastP.blk.equipment, s.name);

  var html = '<div class="ex-sheet">' +
    '<div class="ex-sheet-tag">' + (s.group === "cardio" ? esc(GROUP_NAMES[s.group])
      : '<button type="button" class="ex-part-btn" id="ex-part" aria-label="Body part: ' + esc(GROUP_NAMES[s.group]) + '. Change">' + esc(GROUP_NAMES[s.group]) + ' <span>Change</span></button>') +
      (s.equipment ? ' &middot; ' + esc(s.equipment) : '') + '</div>' +
    (siblings.length > 1 ? '<div class="segmented ex-equip-switch">' + siblings.map(function (k) {
      return '<button class="seg-btn' + (k === key ? " selected" : "") + '" data-ex-equip="' + esc(k) + '">' + esc(series[k].equipment || "None") + '</button>';
    }).join("") + '</div>' : '') +
    '<div class="ov-tiles is-' + tiles.length + '">' + tiles.map(function (t) {
      return '<div class="ov-tile"><div class="ov-value num">' + esc(t.value) + '</div><div class="ov-label">' + esc(t.label) + '</div>' +
        '<div class="ov-sub">' + esc(t.sub) + '</div></div>';
    }).join("") + '</div>' +
    (change ? '<p class="ex-change">' + change + ' <span>in ' + esc(range().name) + '</span></p>' : '') +
    (s.measures.length > 1 ? '<div class="segmented ex-measure">' + s.measures.map(function (x) {
      return '<button class="seg-btn' + (x.key === m.key ? " selected" : "") + '" data-measure="' + x.key + '">' + esc(x.label) + '</button>';
    }).join("") + '</div>' : '') +
    '<div class="chart-card">' +
      '<div class="chart-readout" id="ex-readout" aria-live="polite"></div>' +
      (vals.length > 1
        ? '<svg id="ex-chart" class="ex-chart" viewBox="0 0 320 180" role="img" aria-label="' + esc(m.label + " over time") + '"></svg>'
        : '<div class="empty-state" style="padding:18px 4px;">' + (vals.length ? "Log it once more in this range to see a trend." : "Not logged in " + esc(range().name) + ".") + '</div>') +
    '</div>' +
    '<div class="segmented ex-range">' + RANGES.map(function (r) {
      return '<button class="seg-btn' + (r.key === range().key ? " selected" : "") + '" data-ex-range="' + r.key + '">' + r.label + '</button>';
    }).join("") + '</div>' +
    '<div class="ex-last"><span>Last time &middot; ' + esc(shortDay(lastP.date)) + '</span><strong>' + esc(lastLine || "") + '</strong></div>' +
  '</div>';
  var body = openListSheet(s.name, html);
  var part = body.querySelector("#ex-part");
  if (part) part.addEventListener("click", function () {
    openBodyPartPicker(findExercise(s.exerciseId), function () { var fresh = buildSeries(); renderProgress(); openExercise(key, fresh); });
  });
  body.querySelectorAll("[data-ex-equip]").forEach(function (b) {
    b.addEventListener("click", function () { openExercise(b.getAttribute("data-ex-equip"), series); });
  });
  body.querySelectorAll("[data-measure]").forEach(function (b) {
    b.addEventListener("click", function () { measureByKey[key] = b.getAttribute("data-measure"); openExercise(key, series); });
  });
  body.querySelectorAll("[data-ex-range]").forEach(function (b) {
    b.addEventListener("click", function () { setRange(b.getAttribute("data-ex-range")); openExercise(key, series); renderProgress(); });
  });
  var readout = body.querySelector("#ex-readout");
  var describe = function (x) {
    var extra = m.key === "top" && x.p.n.topReps ? " &times; " + x.p.n.topReps : "";
    return '<b class="num">' + esc(m.fmt(x.v)) + extra + '</b><span>' + esc(calendarDate(x.date)) + (x.p.wk.title ? " &middot; " + esc(x.p.wk.title) : "") + '</span>';
  };
  if (vals.length > 1) lineChart(body.querySelector("#ex-chart"), readout, vals, m, describe);
  else if (vals.length) readout.innerHTML = describe(vals[0]);
}

/* A line over time (spaced by date, not evenly), with the low and high
   marked. Drag along it: the nearest session lights up and the readout
   above says what it was. Let go and it goes back to the latest. */
function lineChart(svg, readout, vals, m, describe) {
  var W = 320, H = 180, padL = 44, padR = 8, padT = 14, padB = 20;    // the low and high sit in the left margin
  var t0 = new Date(vals[0].date).getTime(), t1 = new Date(vals[vals.length - 1].date).getTime();
  if (t1 === t0) t1 = t0 + 1;
  var vs = vals.map(function (x) { return x.v; });
  var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
  if (lo === hi) { lo -= Math.abs(lo) * 0.05 || 1; hi += Math.abs(hi) * 0.05 || 1; }
  var span = hi - lo;
  var yLo = lo - span * 0.12, yHi = hi + span * 0.18;
  var inv = m.better < 0;                       // pace: faster (lower) is drawn higher
  var x = function (d) { return padL + ((new Date(d).getTime() - t0) / (t1 - t0)) * (W - padL - padR); };
  var y = function (v) { var f = (v - yLo) / (yHi - yLo); return padT + (inv ? f : 1 - f) * (H - padT - padB); };
  var ns = "http://www.w3.org/2000/svg";
  var mk = function (tag, a) { var n = document.createElementNS(ns, tag); for (var k in a) n.setAttribute(k, a[k]); return n; };
  svg.innerHTML = "";
  [lo, hi].forEach(function (v) {
    svg.appendChild(mk("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v), stroke: "var(--border)", "stroke-width": 1, "stroke-dasharray": "3 4" }));
    var t = mk("text", { x: padL - 6, y: y(v) + 3.5, "text-anchor": "end", fill: "var(--text-faint)", "font-size": "9.5" });
    t.textContent = m.fmt(v).replace(/ \/.*/, "");
    svg.appendChild(t);
  });
  var gid = "pg" + Math.random().toString(36).slice(2, 8);
  var defs = mk("defs", {}), g = mk("linearGradient", { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
  g.appendChild(mk("stop", { offset: "0%", "stop-color": "var(--accent)", "stop-opacity": "0.28" }));
  g.appendChild(mk("stop", { offset: "100%", "stop-color": "var(--accent)", "stop-opacity": "0" }));
  defs.appendChild(g); svg.appendChild(defs);
  var line = vals.map(function (p) { return x(p.date).toFixed(1) + "," + y(p.v).toFixed(1); }).join(" ");
  var base = H - padB;
  svg.appendChild(mk("polygon", { points: line + " " + x(vals[vals.length - 1].date) + "," + base + " " + x(vals[0].date) + "," + base, fill: "url(#" + gid + ")" }));
  svg.appendChild(mk("polyline", { points: line, fill: "none", stroke: "var(--accent)", "stroke-width": 2.5, "stroke-linecap": "round", "stroke-linejoin": "round" }));
  var dots = vals.map(function (p) {
    var c = mk("circle", { cx: x(p.date), cy: y(p.v), r: vals.length > 30 ? 2 : 3.2, fill: "var(--surface)", stroke: "var(--accent)", "stroke-width": 1.8 });
    svg.appendChild(c);
    return c;
  });
  [0, vals.length - 1].forEach(function (i, j) {
    var t = mk("text", { x: j ? W - padR : padL, y: H - 5, "text-anchor": j ? "end" : "start", fill: "var(--text-faint)", "font-size": "9.5" });
    t.textContent = shortDay(vals[i].date);
    svg.appendChild(t);
  });
  var guide = mk("line", { x1: 0, x2: 0, y1: padT - 6, y2: base, stroke: "var(--text-faint)", "stroke-width": 1, opacity: 0 });
  var ring = mk("circle", { cx: 0, cy: 0, r: 6, fill: "var(--accent)", stroke: "var(--surface)", "stroke-width": 2.5, opacity: 0 });
  svg.appendChild(guide); svg.appendChild(ring);
  var show = function (i) {
    var p = vals[i], px = x(p.date), py = y(p.v);
    guide.setAttribute("x1", px); guide.setAttribute("x2", px); guide.setAttribute("opacity", i === vals.length - 1 ? 0 : 0.6);
    ring.setAttribute("cx", px); ring.setAttribute("cy", py); ring.setAttribute("opacity", 1);
    dots.forEach(function (d, k) { d.setAttribute("opacity", k === i ? 0 : 1); });
    readout.innerHTML = describe(p);
  };
  var nearest = function (relX) {
    var best = 0, bd = Infinity;
    vals.forEach(function (p, i) { var d = Math.abs(x(p.date) - relX); if (d < bd) { bd = d; best = i; } });
    return best;
  };
  show(vals.length - 1);
  follow(svg, function (relX) { show(nearest(relX)); }, function () { show(vals.length - 1); }, W);
}

/* ----------------------------- startup -----------------------------
   What this file does once, when the app opens: wire up its buttons and
   set its starting values. app.js calls this in a fixed order. */

export function startProgress() {
  document.getElementById("progress-search").addEventListener("input", function (e) {
    progressQuery = e.target.value;
    renderExercises(buildSeries(), window_());
  });
}
