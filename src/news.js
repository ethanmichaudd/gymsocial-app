/**
 * One-time announcements: "What's new" after an update.
 *
 * Shown once per phone to someone who used the app before this update, the
 * next time they open it. It says what changed and how to use each thing,
 * with a button to try it. After it has been dismissed (Got it, Close, a tap
 * outside, or one of the "try it" buttons) it never comes back.
 *
 * Someone opening the app for the very first time never sees it: the
 * walkthrough (tour.js) covers everything for them.
 *
 * For the next update: write a new UPDATE (with a new key) and the last one
 * is simply never shown again.
 */
import { activateTab, closeListSheet, esc, openListSheet } from "./core.js";
import { openPal, sparkImg } from "./pal.js";
import { openSettings } from "./settings.js";

var UPDATE = {
  key: "gymsocial_news_v10_spark",
  title: "What’s new",
  lead: "Meet Spark, plan workouts ahead, and set up your equipment your way.",
  items: [
    {
      art: function () { return sparkImg("news"); },
      title: "Meet Spark, your workout pal",
      lines: [
        "Tap Spark at the top of Home or Log.",
        "Say what you did, like <b>“3x8 bench at 185, then a 2 mile run”</b>, and Spark fills in your log for you to check and save.",
        "Or ask <b>“Plan my week”</b> and it plans workouts from what you’ve lifted before."
      ],
      action: "Try Spark", go: "pal"
    },
    {
      art: function () {
        return '<span class="news-cal" aria-hidden="true"><i></i><i class="is-plan"></i><i></i><i class="is-plan"></i></span>';
      },
      title: "Planned workouts on your calendar",
      lines: [
        "A plan shows as a dashed ring on its day. Tap a day ahead and <b>Plan a workout</b>, or let Spark plan them.",
        "Tap the ring to see it, change it or move it. <b>Start</b> fills in your log when you’re ready.",
        "A plan never gets in the way: log anything you like instead, any day."
      ],
      action: "See my calendar", go: "home"
    },
    {
      art: function () {
        return '<span class="news-chips" aria-hidden="true"><b>Dumbbell</b><span>Per hand</span></span>';
      },
      title: "Your equipment, your way",
      lines: [
        "In Settings, tap any equipment to rename it, hide it or delete it.",
        "Set how its weight counts: <b>per hand</b> (two 50s are 100 lb), <b>per side</b>, or the <b>total</b>."
      ],
      action: "Open Settings", go: "settings"
    }
  ]
};

/* Was anything saved on this phone before this visit? Read as the file
   loads, before the app saves its starting data for a first-time visitor
   (which comes with sample workouts, so "has workouts" can't tell). */
var hadSavedData = false;
try { hadSavedData = localStorage.getItem("gymsocial_v1") !== null; } catch (e) { /* storage blocked */ }

function seen() {
  try { return localStorage.getItem(UPDATE.key) === "1"; } catch (e) { return true; }   // can't remember: don't nag
}

function markSeen() {
  try { localStorage.setItem(UPDATE.key, "1"); } catch (e) { /* storage blocked */ }
}

/* Has this phone used the app before today? Saved data on it, or an account. */
function usedBefore() {
  if (hadSavedData) return true;
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k === "gymsocial_sync_v1" || /^sb-.*-auth-token$/.test(k)) return true;
    }
  } catch (e) { /* storage blocked */ }
  return false;
}

function newsHtml() {
  return '<div class="news">' +
    '<p class="news-lead">' + esc(UPDATE.lead) + '</p>' +
    UPDATE.items.map(function (it, i) {
      return '<section class="news-item">' +
        '<div class="news-art">' + it.art() + '</div>' +
        '<div class="news-body">' +
          '<h3 class="news-title">' + esc(it.title) + '</h3>' +
          it.lines.map(function (l) { return '<p class="news-line">' + l + '</p>'; }).join("") +
          '<button type="button" class="news-try" data-news-go="' + i + '">' + esc(it.action) + ' &rsaquo;</button>' +
        '</div>' +
      '</section>';
    }).join("") +
    '<button type="button" class="btn btn-primary btn-block" id="news-ok">Got it</button>' +
  '</div>';
}

/* Opens it now (Settings -> What's new uses this too). */
export function openNews() {
  var overlay = document.getElementById("list-modal-overlay");
  var body = openListSheet(UPDATE.title, newsHtml());
  // Any way of closing it counts as dismissed. If something else takes over
  // the sheet first (a notification opening the Inbox), it will show next time.
  var onClick = function () {
    setTimeout(function () {
      if (overlay.classList.contains("open")) return;
      overlay.removeEventListener("click", onClick);
      if (!document.getElementById("news-ok")) return;
      markSeen();
    }, 0);
  };
  overlay.addEventListener("click", onClick);
  var done = function () {
    markSeen();
    overlay.removeEventListener("click", onClick);
    closeListSheet();
  };
  body.querySelector("#news-ok").addEventListener("click", done);
  body.querySelectorAll("[data-news-go]").forEach(function (b) {
    b.addEventListener("click", function () {
      var go = UPDATE.items[Number(b.getAttribute("data-news-go"))].go;
      done();
      // after the sheet has slid away, so the next one opens cleanly
      setTimeout(function () {
        if (go === "pal") { activateTab("home"); openPal(); }
        else if (go === "settings") openSettings();
        else activateTab("home");
      }, 320);
    });
  });
}

export function startNews() {
  if (seen()) return;
  if (!usedBefore()) { markSeen(); return; }
  // opened from a notification or a shared link: that comes first today
  if (/[?&](workout|friends|inbox|recap|add)=/.test(location.search)) return;
  setTimeout(function () {
    if (seen() || document.querySelector(".modal-overlay.open")) return;
    openNews();
  }, 700);
}
