/**
 * Abs: "+ Add Abs" on the Log screen, next to "+ Add Cardio".
 *
 * A sheet of the usual ab exercises (and any you added). Tap the ones you're
 * doing, then Add: each one comes in with last time's numbers, counted the
 * way it's done: reps (crunches, leg raises) or a hold (planks). Pick two or
 * more and they come in as a circuit, one after another (the same pairing
 * as a superset), unless you switch that off.
 *
 * They're ordinary exercises marked as core, so history, Next up, charts and
 * sync all just work, and Progress shows them under Abs.
 */
import { closeListSheet, esc, openListSheet, persist, state, titleCase, uid } from "./core.js";
import { blockFromLastTime, draft, exerciseKey, renderLog, retiredExercise } from "./log.js";

/* name, how it's counted, and where the weight (if any) goes */
var AB_BUILTIN = [
  ["Crunch", "reps"], ["Plank", "time"], ["Hanging Leg Raise", "reps"], ["Russian Twist", "reps"],
  ["Ab Wheel Rollout", "reps"], ["Leg Raise", "reps"], ["Bicycle Crunch", "reps"], ["Side Plank", "time"],
  ["Dead Bug", "reps"], ["Sit-Up", "reps"], ["V-Up", "reps"], ["Mountain Climber", "reps"], ["Hollow Hold", "time"]
];
var BUILTIN_NAMES = AB_BUILTIN.map(function (a) { return a[0]; });

function findExerciseNamed(name) {
  var key = exerciseKey(name);
  return state.exercises.filter(function (e) {
    return !retiredExercise(e.id) && e.metric !== "cardio" && exerciseKey(e.name) === key;
  })[0] || null;
}

/* The exercise for an ab name: yours if you have it (marked as core), made if not. */
export function ensureAbExercise(name, metric) {
  var ex = findExerciseNamed(name);
  if (ex) {
    if (ex.category !== "core") { ex.category = "core"; }
    return ex;
  }
  ex = { id: uid("ex"), name: name, category: "core", metric: metric === "time" ? "time" : "reps" };
  state.exercises.push(ex);
  return ex;
}

/* Built-ins first, then core exercises you made yourself. */
function abList() {
  var mine = state.exercises.filter(function (e) {
    return e.category === "core" && !retiredExercise(e.id) && BUILTIN_NAMES.indexOf(e.name) === -1;
  }).map(function (e) { return [e.name, e.metric === "time" ? "time" : "reps"]; });
  return AB_BUILTIN.concat(mine);
}

function openAbPicker(done) {
  var picked = [];
  var circuit = true;
  var el = openListSheet("Add abs", '<div class="ab-picker" id="ab-picker"></div>');
  var box = el.querySelector("#ab-picker");
  var draw = function () {
    var list = abList();
    box.innerHTML = '<p class="setting-help ab-help">Tap what you’re doing. Each comes in with last time’s numbers.</p>' +
      '<div class="ab-grid">' + list.map(function (a, i) {
        var on = picked.indexOf(a[0]) !== -1;
        return '<button type="button" class="ab-pick' + (on ? " is-on" : "") + '" data-ab="' + i + '" aria-pressed="' + on + '">' +
          '<span class="ab-pick-name">' + esc(a[0]) + '</span><span class="ab-pick-how">' + (a[1] === "time" ? "Hold" : "Reps") + '</span>' +
          (on ? '<span class="ab-pick-n">' + (picked.indexOf(a[0]) + 1) + '</span>' : '') + '</button>';
      }).join("") +
      '<button type="button" class="ab-pick is-add" data-ab-add="1"><span class="ab-pick-name">+ Your own</span><span class="ab-pick-how">Any ab exercise</span></button>' +
      '</div>' +
      '<div class="ab-own" id="ab-own" hidden>' +
        '<input type="text" id="ab-own-name" maxlength="40" placeholder="e.g. Toes to Bar" autocomplete="off">' +
        '<div class="segmented" id="ab-own-how"><button type="button" class="seg-btn selected" data-how="reps">Reps</button><button type="button" class="seg-btn" data-how="time">Hold</button></div>' +
        '<button type="button" class="btn btn-ghost btn-block" id="ab-own-save">Add to the list</button>' +
      '</div>' +
      (picked.length > 1
        ? '<label class="ab-circuit"><input type="checkbox" id="ab-circuit"' + (circuit ? " checked" : "") + '> As a circuit, one after another</label>'
        : '') +
      '<button type="button" class="btn btn-primary btn-block" id="ab-go"' + (picked.length ? '' : ' disabled') + '>' +
        (picked.length ? 'Add ' + picked.length + (picked.length === 1 ? ' exercise' : ' exercises') : 'Pick at least one') + '</button>';
    box.querySelectorAll("[data-ab]").forEach(function (b) {
      b.addEventListener("click", function () {
        var name = list[Number(b.getAttribute("data-ab"))][0];
        var at = picked.indexOf(name);
        if (at === -1) picked.push(name); else picked.splice(at, 1);
        draw();
      });
    });
    var c = box.querySelector("#ab-circuit");
    if (c) c.addEventListener("change", function () { circuit = c.checked; });
    var own = box.querySelector("#ab-own");
    var how = "reps";
    box.querySelector("[data-ab-add]").addEventListener("click", function () {
      own.hidden = false;
      box.querySelector("#ab-own-name").focus();
    });
    box.querySelectorAll("#ab-own-how [data-how]").forEach(function (b) {
      b.addEventListener("click", function () {
        how = b.getAttribute("data-how");
        box.querySelectorAll("#ab-own-how [data-how]").forEach(function (x) { x.classList.toggle("selected", x === b); });
      });
    });
    var saveOwn = function () {
      var name = titleCase(box.querySelector("#ab-own-name").value.trim());
      if (!name) return;
      var ex = ensureAbExercise(name, how);
      persist();
      if (picked.indexOf(ex.name) === -1) picked.push(ex.name);
      draw();
    };
    box.querySelector("#ab-own-save").addEventListener("click", saveOwn);
    box.querySelector("#ab-own-name").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); saveOwn(); } });
    box.querySelector("#ab-go").addEventListener("click", function () {
      if (!picked.length) return;
      var byName = {};
      abList().forEach(function (a) { byName[a[0]] = a[1]; });
      var blocks = picked.map(function (name) { return blockFromLastTime(ensureAbExercise(name, byName[name] || "reps"), null); });
      if (circuit && blocks.length > 1) {
        var ss = uid("ss");
        blocks.forEach(function (b) { b.superset = ss; });
      }
      persist();
      closeListSheet();
      done(blocks);
    });
  };
  draw();
}

/* ----------------------------- startup ----------------------------- */

export function startAbs() {
  document.getElementById("add-abs-btn").addEventListener("click", function () {
    openAbPicker(function (blocks) {
      draft.exercises = draft.exercises.concat(blocks);
      renderLog();
    });
  });
}
