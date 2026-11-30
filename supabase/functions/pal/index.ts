// GymSocial — "pal" Edge Function (the AI workout pal)
//
// The app sends what you typed plus a short summary of your training (your
// exercise names, equipment, the last few weeks). This asks Google's Gemini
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
    name: { type: "STRING", description: "Exercise or activity name, spelled exactly as in the user's list when it's there" },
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
          exercises: { type: "ARRAY", items: EXERCISE },
        },
        required: ["date", "title", "exercises"],
      },
    },
    exercises: { type: "ARRAY", items: EXERCISE, description: "kind log only" },
  },
  required: ["kind", "message"],
};

const RULES = `You are the workout pal inside GymSocial, a gym logging app. Be brief and friendly.
Decide what the user wants:
- They describe a workout they did or are doing ("3x8 bench at 185, then a 2 mile run") -> kind "log": turn exactly what they said into exercises. Never add anything they didn't say. Unknown numbers stay null.
- They ask for a plan, a routine, a program, or what to do on some day(s) -> kind "plans": one entry per training day, dated between today and 28 days from today, never in the past, at most 14. Respect their weekly goal and how often they train. Leave rest days out.
- Anything else -> kind "answer": at most 60 words.
Plans:
- Use the user's own exercise and activity names, spelled exactly, whenever one fits. Only invent a new exercise when nothing in their list fits.
- Equipment must be one of the user's equipment names, or null.
- Weights come from their history: the same as last time, or at most about 5% more, rounded to 2.5 (lb) or 1.25 (kg). With no history, give reps and leave weight null.
- Mostly 3 to 5 exercises a lifting day, 2 to 4 sets each. Cardio is one exercise with minutes and/or distance.
- A plan for a single day the user named is fine; so is a full week.
Safety: you are not a doctor. For pain, injury, illness or anything medical, say to stop and see a professional, kind "answer", no plan.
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
  let body: { message?: string; context?: unknown };
  try { body = await req.json(); } catch { return reply(400, { error: "That didn't come through. Try again." }); }
  const message = String(body.message || "").trim().slice(0, MAX_MESSAGE);
  if (!message) return reply(400, { error: "Type something first." });
  const context = JSON.stringify(body.context ?? {}).slice(0, MAX_CONTEXT);

  // ---- today's count (skipped until 013_pal.sql has been run) ----
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: used, error: countErr } = await admin.rpc("pal_count", { p_user: who.user.id });
  if (!countErr && typeof used === "number" && used > DAILY_LIMIT) {
    return reply(429, { error: `That's today's ${DAILY_LIMIT} asks. The pal is back tomorrow.`, code: "limit" });
  }

  // ---- ask Gemini ----
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: RULES }] },
        contents: [{ role: "user", parts: [{ text: `About me (JSON): ${context}\n\nMe: ${message}` }] }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 4096,
          responseMimeType: "application/json",
          responseSchema: SCHEMA,
        },
      }),
    },
  );
  if (res.status === 429) return reply(503, { error: "The pal is busy right now. Try again in a minute.", code: "busy" });
  if (!res.ok) {
    console.warn("Gemini", res.status, (await res.text()).slice(0, 500));
    return reply(502, { error: "The pal couldn't answer. Try again." });
  }
  const out = await res.json();
  const text = out?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  let answer;
  try { answer = JSON.parse(text); } catch {
    return reply(502, { error: "The pal got muddled. Try saying it another way." });
  }
  if (!answer || !["plans", "log", "answer"].includes(answer.kind)) {
    return reply(502, { error: "The pal got muddled. Try saying it another way." });
  }
  return reply(200, answer);
});
