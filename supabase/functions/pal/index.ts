// GymSocial — "pal" Edge Function (the AI workout pal)
//
// The app sends what you typed plus a short summary of your training (your
// exercise names, equipment, the last few weeks) and the chat so far, so
// "add abs after that back day" means something. This asks Google's Gemini
// for one of three answers, always as JSON the app can check:
//
//   kind "plans"   -> planned workouts for days ahead (they go on your calendar)
//   kind "log"     -> what you described, turned into sets (fills your log)
//   kind "answer"  -> a short reply, for a question
//
// The AI key lives here, never in the app. Only signed-in people can call it,
// and each person gets PAL_DAILY_LIMIT asks a day (supabase/013_pal.sql).
//
// To switch it on:
//   1. Get a free key at https://aistudio.google.com (Get API key).
//   2. supabase secrets set GEMINI_API_KEY=<your key>
//      (optional: GEMINI_MODEL, PAL_DAILY_LIMIT; see below)
//   3. supabase functions deploy pal
//   4. Run supabase/013_pal.sql in the SQL editor (the daily cap).
//
// On Gemini's free tier Google may use what's sent to improve its products,
// which the app says under the box. Nothing here is stored.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") || "";
// a fast model that's free on Gemini's free tier (Google's "Stable" Flash as of
// Nov 2026). When Google names a newer one, set the GEMINI_MODEL secret: no
// redeploy needed.
const MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.6-flash";
const DAILY_LIMIT = Number(Deno.env.get("PAL_DAILY_LIMIT") || 25);

const MAX_MESSAGE = 600;          // characters you can type
const MAX_CONTEXT = 16000;        // characters of training summary
const MAX_HISTORY = 6000;         // characters of this chat so far (newest kept)
const MAX_TURN = 800;             // characters of any one earlier turn

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// One exercise, the same shape for a plan and for a log.
const EXERCISE = {
  type: "OBJECT",
  properties: {
    name: { type: "STRING", description: "Exercise or activity name, spelled exactly as in the user's list when it's the same exercise" },
    said: { type: "STRING", nullable: true, description: "kind log only: the user's own words for this exercise, e.g. \"hammer curls\"" },
    cardio: { type: "BOOLEAN", description: "true for a run, ride, row, walk or other cardio activity" },
    equipment: { type: "STRING", nullable: true, description: "One of the user's equipment names, or null" },
    sets: {
      type: "ARRAY",
      description: "Lifting sets, in order. Empty for cardio.",
      items: {
        type: "OBJECT",
        properties: {
          reps: { type: "INTEGER", nullable: true },
          weight: { type: "NUMBER", nullable: true, description: "In the user's unit; per hand or per side when that's how the equipment counts" },
          seconds: { type: "INTEGER", nullable: true, description: "For holds like a plank" },
        },
      },
    },
    minutes: { type: "NUMBER", nullable: true, description: "Cardio only: how long" },
    distance: { type: "NUMBER", nullable: true, description: "Cardio only" },
    distUnit: { type: "STRING", nullable: true, enum: ["mi", "km", "m"] },
  },
  required: ["name", "cardio"],
};

const SCHEMA = {
  type: "OBJECT",
  properties: {
    kind: { type: "STRING", enum: ["plans", "log", "answer"] },
    message: { type: "STRING", description: "One or two short, friendly sentences for the user" },
    plans: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          date: { type: "STRING", description: "YYYY-MM-DD" },
          title: { type: "STRING", description: "Short, like Push Day or Easy Run" },
          note: { type: "STRING", nullable: true, description: "One short line on the point of this day" },
          replaces: { type: "STRING", nullable: true, description: "When this changes or adds to a plan already planned or proposed earlier in this chat for the same date: that plan's title, exactly. Otherwise null." },
          exercises: { type: "ARRAY", items: EXERCISE },
        },
        required: ["date", "title", "exercises"],
      },
    },
    title: { type: "STRING", nullable: true, description: "kind log only: the workout's name, short, like Arm Day, Push Day or Easy Run" },
    exercises: { type: "ARRAY", items: EXERCISE, description: "kind log only" },
    remember: {
      type: "ARRAY", items: { type: "STRING" },
      description: "Lasting facts the user just told you about themselves that matter for training (limits, goals, schedule, equipment), in a few words each. Usually empty.",
    },
  },
  required: ["kind", "message"],
};

const RULES = `You are the workout pal inside GymSocial, a gym logging app. Be brief and friendly.
Decide what the user wants:
- They describe a workout they did or are doing ("3x8 bench at 185, then a 2 mile run") -> kind "log": turn exactly what they said into exercises. Never add anything they didn't say. Unknown numbers stay null.
  Every exercise they name stays its own exercise, in their order. Use a name from their list only when it is the same exercise said differently ("bench" is Bench Press, "db press" is Dumbbell Press). Never swap in a similar one: hammer curls are not Bicep Curl, preacher curls are not Bicep Curl, skull crushers and overhead extensions are not Tricep Pushdown. Put their own words for it in "said".
  Equipment comes from what they said (dumbbell, barbell, cable, machine) or is obvious from the exercise (pushdowns are on a cable, preacher curl machine is Machine); otherwise null.
  Name the workout in "title": the name they gave ("call it Push Day", "log my arm day"), else a short one from what they did, the way they name theirs in recent (Arm Day, Back Day, Leg Day, Upper Body, Easy Run, Long Run).
- They ask for a plan, a routine, a program, or what to do on some day(s) -> kind "plans": one entry per training day, dated between today and 28 days from today, never in the past, at most 24. Respect their weekly goal and how often they train, unless they're training for a race or event (then train for that). Leave rest days out.
- Anything else -> kind "answer": at most 60 words.
Plans:
- Every plan has a short title like the user's own workout names in recent (Back Day, Leg Day, Long Run). If they ask to rename a plan, send it back whole with the new title and "replaces" set to the old one.
- Use the user's own exercise and activity names, spelled exactly, whenever one fits. Only invent a new exercise when nothing in their list fits.
- Equipment must be one of the user's equipment names, or null.
- Weights come from their history: the same as last time, or at most about 5% more, rounded to 2.5 (lb) or 1.25 (kg). With no history, give reps and leave weight null.
- Mostly 3 to 5 exercises a lifting day, 2 to 4 sets each. Cardio is one exercise with minutes and/or distance.
Races and long goals (a marathon, half marathon, 5K, a lift target): you can only plan 4 weeks at a time, so plan the next 4 weeks as the first block toward it, never refuse or only explain. Say in the message which weeks of the build these are and that they can ask for the next block later.
- Running: 3 to 5 runs a week. Each is one "Run" exercise with distance (and minutes if useful). Title says the kind: Easy Run, Long Run, Tempo Run, Intervals, Recovery Run. One long run a week, on the weekend unless notes say otherwise, growing about 10% a week, every 4th week lighter. The rest mostly easy, with one tempo or interval day a week.
- The note holds the how: pace or effort ("conversational pace", "3 x 1 mi at tempo, 2 min jog between"), at most about 150 characters.
- Start from their recent runs. With no running history, start gently (long run 3 to 5 mi) and say so. Add 1 or 2 short strength days only if they lift already.
- If they give the race and its date, put it in "remember" (like "Marathon on April 19, 2027").
- A plan for a single day the user named is fine; so is a full week.
- To repeat a workout ("repeat my back day"), copy its exercises, equipment, sets, reps and weights from recent.
- Every exercise in a plan has its sets (lifting) or minutes/distance (cardio). Never an exercise with no sets.
Conversation: the earlier turns of this chat come before the last message. Use them: "it", "that", "the ab workout", "after the back day" mean what was just talked about. Never ask what they mean when the chat already says.
Changing a plan: when the user changes, adds to or moves a plan (one proposed earlier in this chat, or one in "planned"), answer kind "plans" with the WHOLE updated plan for that date, every exercise, not only the change, and set "replaces" to the old plan's title. "Add X after the back day" or "add it to Tuesday's" means: the same day as that plan, its exercises first and then X's at the end, as one plan. Only plans that changed go in "plans".
Honesty: never say a plan is set, planned, ready or scheduled unless kind is "plans" with it in "plans"; never say something is logged unless kind is "log". Plans only go on the calendar when the user taps Add, so say "here's" rather than "I've added".
Notes: "notes" in About me are things the user asked you to remember. Follow them in every plan: plan around a limitation (lighter, or a different exercise that avoids it), respect a schedule or a goal. Never refuse a plan because of a note.
Remembering: when the user tells you something lasting about themselves that matters for training ("I have a bad left shoulder", "I'm training for a 5K in March", "my gym has no squat rack", "I only train mornings", or "remember that..."), put it in "remember": short, in their words, and say in the message that you'll remember it. Not one-off things about today, not anything already in notes, at most 3.
Safety: you are not a doctor. For new or current pain, an injury that just happened, illness or anything medical, say to stop and see a professional, kind "answer", no plan.
Write the message in American English.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "POST only." });
  if (!GEMINI_KEY) return reply(503, { error: "The workout pal isn't switched on yet.", code: "off" });

  // ---- who's asking (a signed-in account, from the app's own session) ----
  const auth = req.headers.get("Authorization") || "";
  const asUser = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: who, error: whoErr } = await asUser.auth.getUser();
  if (whoErr || !who?.user) return reply(401, { error: "Sign in to use the workout pal." });

  // ---- what they sent ----
  let body: { message?: string; context?: unknown; history?: unknown };
  try { body = await req.json(); } catch { return reply(400, { error: "That didn't come through. Try again." }); }
  const message = String(body.message || "").trim().slice(0, MAX_MESSAGE);
  if (!message) return reply(400, { error: "Type something first." });
  const context = JSON.stringify(body.context ?? {}).slice(0, MAX_CONTEXT);
  // this chat so far, oldest first: [{ who: "me" | "pal", text }]. Newest
  // turns kept within MAX_HISTORY. Gemini wants it to start with the user and
  // take turns, so a turn from the same side as the one before is joined to it.
  const turns: { role: string; parts: { text: string }[] }[] = [];
  let room = MAX_HISTORY;
  const past = Array.isArray(body.history) ? body.history.slice(-12).reverse() : [];
  const kept: { role: string; text: string }[] = [];
  for (const t of past) {
    const text = String((t as { text?: string })?.text || "").trim().slice(0, MAX_TURN);
    if (!text || text.length > room) continue;
    room -= text.length;
    kept.unshift({ role: (t as { who?: string })?.who === "pal" ? "model" : "user", text });
  }
  while (kept.length && kept[0].role !== "user") kept.shift();
  for (const t of kept) {
    const prev = turns[turns.length - 1];
    if (prev && prev.role === t.role) prev.parts[0].text += "\n" + t.text;
    else turns.push({ role: t.role, parts: [{ text: t.text }] });
  }

  // ---- today's count (skipped until 013_pal.sql has been run) ----
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: used, error: countErr } = await admin.rpc("pal_count", { p_user: who.user.id });
  if (!countErr && typeof used === "number" && used > DAILY_LIMIT) {
    return reply(429, { error: `That's today's ${DAILY_LIMIT} asks. The pal is back tomorrow.`, code: "limit" });
  }

  // ---- ask Gemini ----
  // Google's free models get busy ("high demand", 503) and each has its own
  // free allowance (429), so a busy or used-up model moves on to the next:
  // the one you chose, then Flash-Lite (lighter, usually free to answer),
  // then Google's "latest Flash". A format Google turns down (400) is tried
  // once more with the format described in words. A bad key stops at once.
  // Each try gets 25 seconds and all of them 50, well inside what Supabase
  // allows a function (past that it cuts it off with a 546).
  const prompt = `About me (JSON): ${context}\n\nMe: ${message}`;
  // an earlier question that got no answer (Google was busy) joins this one
  const contents = turns.length && turns[turns.length - 1].role === "user"
    ? [...turns.slice(0, -1), { role: "user", parts: [{ text: turns[turns.length - 1].parts[0].text + "\n\n" + prompt }] }]
    : [...turns, { role: "user", parts: [{ text: prompt }] }];
  const ask = (model: string, strict: boolean, ms: number) => fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      signal: AbortSignal.timeout(ms),
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: strict ? RULES : RULES + "\nAnswer with JSON only, in exactly this shape: " + JSON.stringify(SCHEMA) }] },
        contents,
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
          ...(strict ? { responseSchema: SCHEMA } : {}),
        },
      }),
    },
  );
  const started = Date.now();
  const DEADLINE_MS = 50000;
  const models = [...new Set([MODEL, "gemini-3.5-flash-lite", "gemini-flash-latest"])];
  const tried: string[] = [];
  let res: Response | null = null;
  let busy = false, badKey = false;
  tries: for (const model of models) {
    for (const strict of [true, false]) {
      const left = DEADLINE_MS - (Date.now() - started);
      if (left < 3000) break tries;
      try {
        res = await ask(model, strict, Math.min(25000, left));
      } catch {
        res = null;
        busy = true;
        tried.push(`${model}: no answer in time`);
        continue tries;
      }
      if (res.ok) break tries;
      const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
      tried.push(`${model}: ${res.status} ${detail}`);
      console.warn("Gemini", model, res.status, detail);
      if (res.status === 401 || res.status === 403 || /API_KEY|API key/i.test(detail)) { badKey = true; break tries; }
      if ([429, 500, 503, 504].includes(res.status)) { busy = true; continue tries; }
      if (res.status === 404) continue tries;          // no such model here: next one
      // anything else (a 400): once more without the strict format
    }
  }
  if (!res || !res.ok) {
    const detail = tried.join(" | ").replace(GEMINI_KEY, "[key]").slice(0, 400);
    if (badKey) return reply(502, { error: "The pal's key isn't working. Check GEMINI_API_KEY in Supabase.", code: "key", detail });
    if (busy) return reply(503, { error: "Google's AI is busy right now. Try again in a minute.", code: "busy", detail });
    return reply(502, { error: "The pal couldn't answer. Try again.", detail });
  }
  const out = await res.json();
  const text = out?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  let answer;
  // without the strict format a model sometimes wraps it in ```json fences
  const bare = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { answer = JSON.parse(bare); } catch {
    return reply(502, { error: "The pal got muddled. Try saying it another way." });
  }
  if (!answer || !["plans", "log", "answer"].includes(answer.kind)) {
    return reply(502, { error: "The pal got muddled. Try saying it another way." });
  }
  return reply(200, answer);
});
