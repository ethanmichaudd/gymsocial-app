/**
 * The workout pal: the ✦ button on Home and the Log screen.
 *
 * You type, it answers one of three ways (supabase/functions/pal):
 *   - a plan: workouts for days ahead, shown here first; "Add to calendar"
 *     puts them on Home as planned days (plans.js). Nothing goes in your log.
 *   - a log: what you described, as sets; "Put it in my log" fills the Log
 *     screen, where you check it and save as usual.
 *   - an answer: a short reply.
 *
 * Everything it sends back is checked here before it touches your data:
 * exercises are matched to your own list (dumbbell curls -> Bicep Curl),
 * dates must be within the next four weeks (at most 24 days planned), and a planned weight is capped
 * at about 5% over what you last lifted.
 */
import { askPal, currentUser } from "./store.js";
import {
  activateTab, calendarDate, closeListSheet, dateInputValue, defaultUnit, dropsWeight, equipmentList, exerciseKey,
  esc, findExercise, lastSessionFor, LOADING_NOTE, metricOf, myWorkouts, openListSheet, signedOut,
  persist, skeletonHtml, state, summarizeSets, uid
} from "./core.js";
import { ensureActivity } from "./cardio.js";
import { exerciseFromWords, fillDraftWith } from "./log.js";
import { addPlans, allPlans, planDate } from "./plans.js";
import { setCalendarMonth } from "./home.js";

var SPARK = '<span class="pal-spark" aria-hidden="true">&#10022;</span>';
/* Spark, the pal's face (public/spark.svg), in three sizes. */
export function sparkImg(size) {
  return '<img class="spark-img is-' + size + '" src="spark.svg" alt="" width="120" height="120">';
}
var SEND_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
  'stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>';
var DAYS_AHEAD = 28;

var thread = [];          // this visit's conversation: { who: "me"|"pal", html, kind, data }
var busy = false;
var waitNote = "";        // shown in the "typing" bubble while it waits to ask again
var retryAsk = null;
var RETRY_MS = 6000;
var NOTE_ICON = '<span aria-hidden="true">&#128278;</span>';

/* ---------- what Spark remembers about you ----------
   Short notes, like "bad left shoulder" or "training for a 5K in March".
   Spark adds one when you tell it something lasting (or say "remember...");
   you can add, see and delete them. Kept in your settings, so they follow
   you to your other phones, and sent with each question so plans use them. */
var MAX_NOTES = 20;

function notes() {
  return state.settings.palNotes || (state.settings.palNotes = []);
}

function addNotes(list) {
  var added = [];
  (list || []).slice(0, 3).forEach(function (t) {
    var text = String(t || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!text) return;
    var key = text.toLowerCase();
    if (notes().some(function (n) { return n.text.toLowerCase() === key; })) return;
    var n = { id: uid("note"), text: text, at: new Date().toISOString() };
    notes().push(n);
    added.push(n);
  });
  if (notes().length > MAX_NOTES) state.settings.palNotes = notes().slice(-MAX_NOTES);
  if (added.length) persist();
  return added;
}

function forgetNote(id) {
  state.settings.palNotes = notes().filter(function (n) { return n.id !== id; });
  persist();
}

/* ---------- what the pal is told about you ----------
   Names and numbers only: your exercises, equipment, goal, and the last six
   weeks as one line a workout. No names of friends, no gyms, no photos. */
function aboutYou() {
  var since = Date.now() - 42 * 864e5;
  var mine = myWorkouts().filter(function (w) { return new Date(w.performedAt).getTime() >= since; })
    .sort(function (a, b) { return new Date(a.performedAt) - new Date(b.performedAt); }).slice(-40);
  var used = {};
  myWorkouts().forEach(function (w) { w.exercises.forEach(function (b) { used[b.exerciseId] = (used[b.exerciseId] || 0) + 1; }); });
  var retired = state.settings.retiredExercises || [];
  var ex = state.exercises.filter(function (e) { return retired.indexOf(e.id) === -1; })
    .sort(function (a, b) { return (used[b.id] || 0) - (used[a.id] || 0); }).slice(0, 150);
  var st = state.settings;
  return {
    today: dateInputValue(new Date().toISOString()),
    weekday: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date().getDay()],
    unit: defaultUnit(),
    goal: st.streakMode === "daily" ? "train every day"
      : st.streakMode === "custom" ? (st.customCount || 4) + " workouts every " + (st.customDays || 10) + " days"
      : (st.weeklyGoal || 3) + " workouts a week",
    exercises: ex.filter(function (e) { return e.metric !== "cardio"; }).map(function (e) { return e.name; }),
    cardio: ex.filter(function (e) { return e.metric === "cardio"; }).map(function (e) { return e.name; }),
    equipment: equipmentList(),
    recent: mine.map(function (w) {
      return dateInputValue(w.performedAt) + " " + (w.title || "Workout") + ": " + w.exercises.map(function (b) {
        var e = findExercise(b.exerciseId);
        var name = e ? e.name : "Exercise";
        return (metricOf(b) === "cardio" ? "" : name + (b.equipment ? " (" + b.equipment + ")" : "") + " ") +
          summarizeSets(b.sets, metricOf(b), b.equipment, name);
      }).join("; ");
    }),
    notes: notes().map(function (n) { return n.text; }),
    // what's already on the calendar, so "add abs to Tuesday's" can keep the rest
    planned: allPlans().filter(function (p) { return !p.doneId && planDate(p) >= new Date(new Date().setHours(0, 0, 0, 0)); })
      .map(function (p) { return p.date + " " + (p.title || "Workout") + ": " + (p.exercises || []).map(blockLine).join("; "); })
  };
}

/* ---------- the pal's exercises -> real blocks ---------- */
var num = function (v, lo, hi) {
  var n = Number(v);
  return v == null || v === "" || !isFinite(n) || n < lo || n > hi ? null : n;
};

/* The heaviest you lifted last time, or null with no history. */
function lastTop(exerciseId, equipment) {
  var last = lastSessionFor(exerciseId, null, equipment || null);
  if (!last) return null;
  var top = null;
  last.block.sets.forEach(function (s) { if (s.weight != null && (top == null || s.weight > top)) top = s.weight; });
  return top;
}

var EQUIP_WORD = /\b(dumbbells?|db|barbells?|bb|cables?|machines?|smith|bodyweight|bw|ez)\b/g;
function words(s) {
  return exerciseKey(String(s || "").toLowerCase().replace(EQUIP_WORD, " ").replace(/\b(with|on|the|a|of)\b/g, " "))
    .split(" ").filter(Boolean);
}
/* "bench" and "Bench Press", or "curls" and "Bicep Curl": one inside the other. */
function sameExercise(a, b) {
  var A = words(a), B = words(b);
  if (!A.length || !B.length) return true;
  var inside = function (x, y) { return x.every(function (w) { return y.indexOf(w) !== -1; }); };
  return inside(A, B) || inside(B, A);
}

function toBlock(item, forPlan) {
  if (!item || !item.name) return null;
  var unit = defaultUnit();
  if (item.cardio) {
    var act = ensureActivity(String(item.name).trim().replace(/\b\w/g, function (c) { return c.toUpperCase(); }));
    var mins = num(item.minutes, 0.5, 600), dist = num(item.distance, 0.01, 300);
    if (mins == null && dist == null) return null;
    return { exerciseId: act.id, metric: "cardio", sets: [{
      reps: null, weight: null, unit: unit, seconds: mins == null ? null : Math.round(mins * 60),
      distance: dist, distUnit: ["mi", "km", "m"].indexOf(item.distUnit) !== -1 ? item.distUnit : (unit === "kg" ? "km" : "mi"),
      intensity: null, heartRate: null, steps: null, prefill: true
    }] };
  }
  // the pal sometimes "matches" hammer curls to your Bicep Curl: what you
  // said wins when it isn't the same exercise (one name inside the other)
  var name = item.name;
  if (!forPlan && item.said && !sameExercise(item.said, item.name)) name = item.said;
  var hit = exerciseFromWords(name, item.equipment);
  if (!hit) return null;
  var blk = { exerciseId: hit.exObj.id, metric: hit.exObj.metric === "time" ? "time" : "reps", equipment: hit.equipment };
  // a plan never jumps more than about 5% over what you last lifted
  var top = forPlan ? lastTop(hit.exObj.id, hit.equipment) : null;
  var cap = top != null ? Math.ceil(top * 1.05 / 2.5) * 2.5 : null;
  blk.sets = (item.sets || []).slice(0, 10).map(function (s) {
    var w = num(s.weight, 0, 2000);
    if (w != null && cap != null && w > cap) w = cap;
    return { reps: num(s.reps, 1, 100), seconds: num(s.seconds, 1, 3600), weight: w, distance: null,
      unit: unit, distUnit: "mi", prefill: true };
  }).filter(function (s) { return s.reps != null || s.seconds != null || s.weight != null; });
  // a planned exercise with no sets: what you did last time, or a plain 3 sets
  if (!blk.sets.length && forPlan) blk.sets = setsFromHistory(blk);
  if (!blk.sets.length) return null;
  if (dropsWeight(blk, blk.metric)) blk.sets.forEach(function (s) { s.weight = null; });
  return blk;
}

function setsFromHistory(blk) {
  var last = lastSessionFor(blk.exerciseId, null, blk.equipment || null);
  var unit = defaultUnit();
  var from = last && last.block.sets.length ? last.block.sets
    : [0, 1, 2].map(function () { return blk.metric === "time" ? { seconds: 30 } : { reps: 10 }; });
  return from.slice(0, 10).map(function (s) {
    return { reps: s.reps == null ? null : s.reps, seconds: s.seconds == null ? null : s.seconds,
      weight: s.weight == null ? null : s.weight, distance: null, unit: unit, distUnit: "mi", prefill: true };
  });
}

function toPlans(list) {
  var today = dateInputValue(new Date().toISOString());
  var last = new Date(); last.setDate(last.getDate() + DAYS_AHEAD);
  var lastDay = dateInputValue(last.toISOString());
  return (list || []).filter(function (p) {
    return p && /^\d{4}-\d{2}-\d{2}$/.test(p.date || "") && p.date >= today && p.date <= lastDay;
  }).slice(0, 24).map(function (p) {
    var blocks = (p.exercises || []).map(function (x) { return toBlock(x, true); }).filter(Boolean);
    return {
      id: uid("plan"), date: p.date, title: String(p.title || "Workout").slice(0, 40),
      note: p.note ? String(p.note).slice(0, 200) : null, source: "ai", doneId: null,
      replaces: p.replaces ? String(p.replaces).slice(0, 40) : null,
      kind: blocks.length === 1 && blocks[0].metric === "cardio" ? "cardio" : "lift", exercises: blocks
    };
  }).filter(function (p) { return p.exercises.length; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}

function blockLine(blk) {
  var e = findExercise(blk.exerciseId);
  var name = e ? e.name : "Exercise";
  var sets = summarizeSets(blk.sets, metricOf(blk), blk.equipment, name);
  return metricOf(blk) === "cardio" ? sets : name + (blk.equipment ? " (" + blk.equipment + ")" : "") + " · " + sets;
}

/* ---------- the sheet ---------- */

function bubble(entry, i) {
  var msg = '<div class="pal-msg is-' + entry.who + (entry.error ? " is-error" : "") + '">' + entry.html +
    (entry.retry != null && i === thread.length - 1 ? '<button type="button" class="pal-retry" data-pal-retry>Try again</button>' : '') +
  '</div>';
  // Spark's replies come with Spark's face
  return entry.who === "pal" ? '<div class="pal-row">' + sparkImg("sm") + msg + '</div>' : msg;
}

function planCardsHtml(entry, at) {
  var plans = entry.data;
  if (entry.added) {
    return '<div class="pal-done">' + SPARK + ' ' + (entry.updated
        ? 'Updated your plan for ' + esc(calendarDate(planDate(entry.updated).toISOString())) + '.'
        : 'On your calendar.') + ' Tap a ringed day on Home to see it, start it or change it.' +
      '<button class="btn btn-ghost btn-block" data-pal-cal="' + at + '">See my calendar</button></div>';
  }
  var old = entry.replaced
    ? '<div class="pal-done is-old">' + (plans.length ? entry.replaced + (entry.replaced === 1 ? " day was" : " days were") + ' changed in the plan below.'
        : 'Changed in the plan below.') + '</div>'
    : '';
  if (!plans.length) return old;
  return old + '<div class="pal-plans">' + plans.map(function (p, i) {
    return '<div class="pal-plan">' +
      '<div class="pal-plan-head"><span class="pal-plan-day">' + esc(calendarDate(planDate(p).toISOString())) +
          (p.replaces ? ' <span class="pal-plan-upd">Update</span>' : '') + '</span>' +
        '<button class="pal-plan-x" data-pal-drop="' + at + ':' + i + '" aria-label="Leave out ' + esc(p.title) + '">&times;</button></div>' +
      '<div class="pal-plan-title">' + esc(p.title) + '</div>' +
      (p.note ? '<div class="pal-plan-note">' + esc(p.note) + '</div>' : '') +
      p.exercises.map(function (b) { return '<div class="pal-plan-ex">' + esc(blockLine(b)) + '</div>'; }).join("") +
    '</div>';
  }).join("") + '</div>' +
  (plans.length
    ? '<button class="btn btn-primary btn-block" data-pal-add="' + at + '">' + (plans.every(function (p) { return p.replaces; })
        ? 'Update my calendar' : 'Add ' + plans.length + (plans.length === 1 ? " day" : " days") + ' to my calendar') + '</button>' +
      '<p class="pal-sub">Planned days only go on your calendar. Log anything you like in between.</p>'
    : '');
}

function logCardHtml(entry, at) {
  if (entry.added) return '<div class="pal-done">' + SPARK + ' In your log. Check it, then Finish workout.</div>';
  return '<div class="pal-plan">' +
    (entry.title ? '<div class="pal-plan-title">' + esc(entry.title) + '</div>' : '') +
    entry.data.map(function (b) {
      return '<div class="pal-plan-ex">' + esc(blockLine(b)) + '</div>';
    }).join("") + '</div>' +
  '<button class="btn btn-primary btn-block" data-pal-log="' + at + '">Put it in my log</button>';
}

function threadHtml() {
  if (!thread.length) {
    return '<div class="pal-hello">' + sparkImg("lg") + '<strong>Hi, I\u2019m Spark! I can plan your training or log a workout for you.</strong>' +
      '<span>Plans go on your calendar as planned days, so they never get in the way of what you log.</span></div>';
  }
  return thread.map(function (t, i) {
    var extra = t.kind === "plans" ? planCardsHtml(t, i) : t.kind === "log" ? logCardHtml(t, i) : "";
    return bubble(t, i) + (extra ? '<div class="pal-extra">' + extra + '</div>' : '');
  }).join("") + (busy ? '<div class="pal-row">' + sparkImg("sm") + '<div class="pal-msg is-pal is-typing">' +
    (waitNote ? '<span class="pal-wait" role="status">' + esc(waitNote) + '</span>' : LOADING_NOTE) + skeletonHtml("row", 1) + '</div></div>' : '');
}

var CHIPS = [
  "Plan my week",
  "Plan an easy run for Saturday",
  "Log: 3x8 bench at 185, then a 2 mile run"
];

export function openPal(opts) {
  if (signedOut() || !currentUser()) {
    var s = openListSheet("Spark", '<div class="signin-card is-flat">' +
      sparkImg("lg") +
      '<div class="signin-card-title">Spark, your workout pal</div>' +
      '<p class="signin-card-text">Plans your week and logs workouts from a sentence. Sign in to use it.</p>' +
      '<button class="btn btn-primary btn-block" data-open-auth="signin">Sign in</button></div>');
    s.querySelector("[data-open-auth]").addEventListener("click", closeListSheet);
    return;
  }
  var el = openListSheet("Spark", '<div class="pal">' +
    '<div class="pal-notes-view" id="pal-notes" hidden></div>' +
    '<div class="pal-thread" id="pal-thread"></div>' +
    '<div class="pal-chips" id="pal-chips">' + CHIPS.map(function (c) {
      return '<button type="button" class="pal-chip" data-pal-chip="' + esc(c.replace(/^Log: /, "")) + '">' + esc(c) + '</button>';
    }).join("") + '</div>' +
    '<div class="pal-box">' +
      '<textarea id="pal-input" rows="2" maxlength="600" placeholder="Plan my week, or: 4x10 squats at 135"></textarea>' +
      '<button type="button" class="pal-send" id="pal-send" aria-label="Send">' + SEND_SVG + '</button>' +
    '</div>' +
    '<p class="pal-fine">Powered by Google Gemini. On its free tier Google may use what you send to improve its products, ' +
      'so leave out anything private. Not medical advice: for pain or injury, see a professional.</p>' +
    '<button type="button" class="pal-knows" id="pal-notes-open"></button>' +
  '</div>');
  var input = el.querySelector("#pal-input");
  if (opts && opts.prompt) input.value = opts.prompt;
  draw(el);

  el.querySelectorAll("[data-pal-chip]").forEach(function (b) {
    b.addEventListener("click", function () { input.value = b.getAttribute("data-pal-chip"); input.focus(); });
  });
  /* Google's free AI gets busy at peak times: the pal waits a few seconds
     and asks once more on its own, then offers a Try again button. */
  var ask = function (text, retried) {
    busy = true;
    draw(el);
    askPal(text, aboutYou(), history()).then(function (res) {
      busy = false;
      waitNote = "";
      var kept = addNotes(res.remember);
      var msg = esc(res.message || "") + (kept.length
        ? '<span class="pal-noted">' + NOTE_ICON + ' Remembered: ' + kept.map(function (n) { return esc(n.text); }).join("; ") +
          ' <button type="button" class="text-link" data-pal-undo="' + kept.map(function (n) { return esc(n.id); }).join(",") + '">Undo</button></span>'
        : "");
      var said = String(res.message || "");
      if (res.kind === "plans") {
        var plans = toPlans(res.plans);
        if (plans.length) {
          supersede(plans);
          thread.push({ who: "pal", kind: "plans", data: plans, text: said, html: msg || "Here's a plan." });
        } else {
          // never "Here's your plan!" with no plan to show
          var none = "I couldn\u2019t put that plan together. Try asking again, maybe naming the day.";
          thread.push({ who: "pal", text: none, html: esc(none) });
        }
      } else if (res.kind === "log") {
        var blocks = (res.exercises || []).map(function (x) { return toBlock(x, false); }).filter(Boolean);
        var cant = "I couldn't turn that into sets. Try something like \u201c3x8 bench at 185\u201d.";
        thread.push(blocks.length
          ? { who: "pal", kind: "log", data: blocks, title: res.title ? String(res.title).replace(/\s+/g, " ").trim().slice(0, 40) : null,
              text: said, html: msg || "Here's what I got." }
          : { who: "pal", text: cant, html: esc(cant) });
      } else {
        thread.push({ who: "pal", text: said, html: msg || "Hmm, I'm not sure." });
      }
      draw(el);
    }, function (err) {
      if (err.code === "busy" && !retried) {
        waitNote = "Google's AI is busy. Trying again in a few seconds\u2026";
        draw(el);
        setTimeout(function () { ask(text, true); }, RETRY_MS);
        return;
      }
      busy = false;
      waitNote = "";
      thread.push({ who: "pal", error: true, retry: err.code === "busy" || err.code === "net" ? text : null,
        html: esc(err.message || "The pal couldn't answer. Try again.") +
          // the technical reason, only when it would help fix something
          (err.detail && err.code !== "busy" ? '<span class="pal-detail">' + esc(err.detail) + '</span>' : '') });
      draw(el);
    });
  };
  retryAsk = function (text) { ask(text, false); };
  var send = function () {
    var text = input.value.trim();
    if (!text || busy) return;
    input.value = "";
    thread.push({ who: "me", text: text, html: esc(text) });
    ask(text, false);
  };
  el.querySelector("#pal-send").addEventListener("click", send);
  el.querySelector("#pal-notes-open").addEventListener("click", function () { showNotes(el, true); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });
}

function draw(el) {
  var box = el.querySelector("#pal-thread");
  if (!box) return;
  box.innerHTML = threadHtml();
  var knows = el.querySelector("#pal-notes-open");
  if (knows) knows.innerHTML = NOTE_ICON + " What Spark remembers about you" + (notes().length ? " (" + notes().length + ")" : "") + " &rsaquo;";
  box.querySelectorAll("[data-pal-undo]").forEach(function (b) {
    b.addEventListener("click", function () {
      b.getAttribute("data-pal-undo").split(",").forEach(forgetNote);
      var line = b.closest(".pal-noted");
      if (line) line.textContent = "Okay, forgotten.";
      draw(el);
    });
  });
  var chips = el.querySelector("#pal-chips");
  if (chips) chips.hidden = thread.length > 0;
  var entryOf = function (b, attr) { return thread[Number(String(b.getAttribute(attr)).split(":")[0])] || null; };
  box.querySelectorAll("[data-pal-drop]").forEach(function (b) {
    b.addEventListener("click", function () {
      var entry = entryOf(b, "data-pal-drop");
      if (!entry) return;
      entry.data.splice(Number(b.getAttribute("data-pal-drop").split(":")[1]), 1);
      draw(el);
    });
  });
  var again = box.querySelector("[data-pal-retry]");
  if (again) again.addEventListener("click", function () {
    var last = thread[thread.length - 1];
    if (!last || last.retry == null || busy || !retryAsk) return;
    thread.pop();                      // the error goes; the question stays
    retryAsk(last.retry);
  });
  box.querySelectorAll("[data-pal-add]").forEach(function (b) {
    b.addEventListener("click", function () {
      var entry = entryOf(b, "data-pal-add");
      if (!entry || entry.added) return;
      // an update takes the place of the plan it changes
      var replaced = addPlans(entry.data, true);
      entry.added = true;
      entry.updated = replaced && entry.data.length === 1 ? entry.data[0] : null;
      draw(el);
    });
  });
  box.querySelectorAll("[data-pal-cal]").forEach(function (b) {
    b.addEventListener("click", function () {
      var first = (entryOf(b, "data-pal-cal") || {}).data;
      if (first && first[0]) { var d = planDate(first[0]); setCalendarMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }
      closeListSheet();
      activateTab("home");
    });
  });
  box.querySelectorAll("[data-pal-log]").forEach(function (b) {
    b.addEventListener("click", function () {
      var entry = entryOf(b, "data-pal-log");
      if (!entry || entry.added) return;
      entry.added = true;
      closeListSheet();
      fillDraftWith(entry.data, entry.title);
    });
  });
  // newest at the bottom, in view
  var sheet = el.closest(".modal-sheet");
  if (sheet) sheet.scrollTop = sheet.scrollHeight;
}

/* The notes, in the same sheet: see them, delete one, add your own. */
function showNotes(el, on) {
  var view = el.querySelector("#pal-notes");
  view.hidden = !on;
  ["#pal-thread", ".pal > .pal-box", "#pal-notes-open"].forEach(function (sel) {
    var x = el.querySelector(sel); if (x) x.hidden = on;
  });
  var chips = el.querySelector("#pal-chips");
  if (chips) chips.hidden = on || thread.length > 0;
  if (!on) { draw(el); return; }
  var list = notes();
  view.innerHTML = '<button type="button" class="text-link pal-notes-back" id="pal-notes-back">&lsaquo; Back to chat</button>' +
    '<h3 class="pal-notes-title">What Spark remembers</h3>' +
    '<p class="pal-sub" style="text-align:left">Spark uses these in every plan. They\u2019re sent along with each question, and saved to your account.</p>' +
    (list.length
      ? '<div class="pal-note-list">' + list.map(function (n) {
          return '<div class="pal-note"><span>' + esc(n.text) + '</span>' +
            '<button type="button" class="pal-plan-x" data-note-del="' + esc(n.id) + '" aria-label="Forget: ' + esc(n.text) + '">&times;</button></div>';
        }).join("") + '</div>'
      : '<p class="pal-sub" style="text-align:left">Nothing yet. Tell Spark things like \u201cI have a bad left shoulder\u201d or \u201cI\u2019m training for a 5K,\u201d or add one here.</p>') +
    '<div class="pal-box"><input type="text" id="pal-note-input" maxlength="120" placeholder="e.g. No squat rack at my gym">' +
      '<button type="button" class="btn btn-primary" id="pal-note-add">Add</button></div>';
  view.querySelector("#pal-notes-back").addEventListener("click", function () { showNotes(el, false); });
  view.querySelectorAll("[data-note-del]").forEach(function (b) {
    b.addEventListener("click", function () { forgetNote(b.getAttribute("data-note-del")); showNotes(el, true); });
  });
  var input = view.querySelector("#pal-note-input");
  var add = function () {
    if (!input.value.trim()) return;
    addNotes([input.value]);
    showNotes(el, true);
  };
  view.querySelector("#pal-note-add").addEventListener("click", add);
  input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); add(); } });
}

/* The chat so far, for Spark to follow along ("add it after the back day").
   Plain words, oldest first; Spark's plan and log cards as short summaries.
   The question being asked now (the last line) is sent on its own. */
var HISTORY_TURNS = 10;
function history() {
  var past = thread.slice();
  if (past.length && past[past.length - 1].who === "me") past.pop();
  return past.filter(function (t) { return !t.error && (t.text || t.data); }).slice(-HISTORY_TURNS).map(function (t) {
    var text = t.text || "";
    if (t.kind === "plans") {
      text += (t.data.length ? "\n[Plan shown" + (t.added ? ", added to their calendar" : ", not added yet") + ": " +
        t.data.map(function (p) {
          return p.date + " \u201c" + p.title + "\u201d: " + p.exercises.map(blockLine).join("; ");
        }).join(" | ") + "]" : "");
    } else if (t.kind === "log") {
      text += "\n[Log shown" + (t.added ? ", put in their log" : "") + ": " + (t.title ? "\u201c" + t.title + "\u201d: " : "") +
        t.data.map(blockLine).join("; ") + "]";
    }
    return { who: t.who, text: text.trim().slice(0, 800) };
  });
}

/* A newer plan takes over from a card not added yet, so only one can be
   added: one for the same day and title (or that says it replaces that
   title), or one with all of that card's exercises in it ("add the abs to
   the back day instead": the ab day card steps aside). */
function supersede(plans) {
  thread.forEach(function (t) {
    if (t.kind !== "plans" || t.added) return;
    var before = t.data.length;
    t.data = t.data.filter(function (q) {
      return !plans.some(function (p) {
        var moved = q.exercises.every(function (e) {
          return p.exercises.some(function (x) { return x.exerciseId === e.exerciseId; });
        });
        return moved || (p.date === q.date && [p.replaces, p.title].filter(Boolean).some(function (n) {
          return n.toLowerCase() === String(q.title).toLowerCase();
        }));
      });
    });
    if (t.data.length !== before) t.replaced = (t.replaced || 0) + before - t.data.length;
  });
}

/* ----------------------------- startup ----------------------------- */

export function startPal() {
  ["home-pal", "log-pal"].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener("click", function () { openPal(); });
  });
}
