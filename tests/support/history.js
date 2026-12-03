/**
 * Twelve weeks of believable training for the signed-in test account, for
 * the Progress tests: push / pull / legs with slowly rising weights (and a
 * bad day now and then), a run most weeks, and ab work. Adds rows to a
 * makeDb() database in the shape the stand-in Supabase serves.
 */
import { ME } from "./supabase.js";

const id = (n) => "f" + String(n).padStart(7, "0") + "-0000-4000-8000-" + String(n).padStart(12, "0");
let seq = 1;

export const EX = {
  bench: { name: "Bench Press", equip: "Barbell" },
  incline: { name: "Incline Dumbbell Press", equip: "Dumbbell" },
  pushdown: { name: "Tricep Pushdown", equip: "Cable" },
  lat: { name: "Lat Pulldown", equip: "Cable" },
  row: { name: "Barbell Row", equip: "Barbell" },
  curl: { name: "Bicep Curl", equip: "Dumbbell" },
  curlMachine: { name: "Bicep Curl", equip: "Machine" },          // same exercise, other equipment: its own line
  squat: { name: "Back Squat", equip: "Barbell" },
  rdl: { name: "Romanian Deadlift", equip: "Barbell" },
  press: { name: "Leg Press", equip: "Machine" },
  plank: { name: "Plank", metric: "time" },
  legRaise: { name: "Hanging Leg Raise", equip: "Bodyweight" },
  crunch: { name: "Cable Crunch", equip: "Cable" },
  run: { name: "Run", metric: "cardio" },
};

export function addHistory(db, { weeks = 12 } = {}) {
  // the account's own exercises (Back Squat is already there)
  const exId = {};
  Object.entries(EX).forEach(([k, e]) => {
    const have = db.exercises.find((x) => x.owner_id === ME && x.name === e.name);
    if (have) { exId[k] = have.id; return; }
    exId[k] = id(seq++);
    db.exercises.push({ id: exId[k], owner_id: ME, name: e.name, category: e.metric === "cardio" ? "cardio" : "other", metric: e.metric || "reps" });
  });
  const day = (daysAgo, hour) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hour, 0, 0, 0); return d; };
  const iso = (d) => d.toISOString().replace("Z", "+00:00");
  const setRow = (weId, n, s) => ({ id: id(seq++), workout_exercise_id: weId, set_number: n, reps: s.reps ?? null, seconds: s.seconds ?? null,
    weight: s.weight ?? null, weight_unit: "lb", distance: s.distance ?? null, distance_unit: "mi", intensity: null, heart_rate: null, steps: null, is_drop: false });
  const block = (wid, i, key, sets) => {
    const weId = id(seq++);
    const e = EX[key];
    return { id: weId, workout_id: wid, exercise_id: exId[key], order_index: i, metric: e.metric || "reps", equipment: e.equip || null, note: null,
      superset_group: null, workout_sets: sets.map((s, n) => setRow(weId, n + 1, s)) };
  };
  const add = (daysAgo, title, blocks) => {
    const wid = id(seq++);
    const start = day(daysAgo, 18);
    db.workouts.push({ id: wid, user_id: ME, gym_id: null, title, performed_at: iso(start), ended_at: iso(new Date(+start + 60 * 60000)),
      calories: null, photo_path: null, workout_exercises: blocks.map((b, i) => block(wid, i, b[0], b[1])) });
  };
  const sets = (n, reps, weight) => Array.from({ length: n }, () => ({ reps, weight }));
  for (let w = weeks - 1; w >= 0; w--) {
    const g = weeks - 1 - w;                 // weeks of progress so far
    const off = w * 7;
    const dip = g === 7 ? -10 : 0;           // one off week
    add(off + 6, "Push Day", [["bench", sets(3, 5, 155 + g * 5 + dip)], ["incline", sets(3, 10, 50 + Math.floor(g / 3) * 5)], ["pushdown", sets(3, 12, 50 + g * 2.5)],
      ["plank", [{ seconds: 45 + g * 5 }, { seconds: 45 + g * 5 }]]]);
    add(off + 5, "Pull Day", [["lat", sets(3, 10, 120 + g * 5)], ["row", sets(3, 8, 135 + g * 5)], ["curl", sets(3, 10, 25 + Math.floor(g / 2) * 2.5)],
      ["legRaise", sets(3, 8 + Math.floor(g / 2), null)]].concat(g >= weeks - 3 ? [["curlMachine", sets(3, 12, 70 + (g - weeks + 3) * 5)]] : []));
    add(off + 3, "Leg Day", [["squat", sets(3, 5, 205 + g * 10 + dip)], ["rdl", sets(3, 8, 165 + g * 5)], ["press", sets(3, 10, 270 + g * 10)],
      ["crunch", sets(3, 15, 60 + g * 5)]]);
    if (g % 4 !== 3) { const mi = Math.round((2 + g * 0.15) * 10) / 10; add(off + 1, "Easy Run", [["run", [{ seconds: Math.round((10 - g * 0.08) * 60 * mi), distance: mi }]]]); }
  }
  return exId;
}
