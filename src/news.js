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
  key: "gymsocial_news_v11_progress",
  title: "What’s new",
  lead: "A new Progress page, abs on the Log screen, and a Spark that follows the conversation.",
  items: [
    {
      art: function () {
        return '<span class="news-bars" aria-hidden="true"><i style="height:40%"></i><i style="height:65%"></i><i style="height:55%"></i><i style="height:90%"></i></span>';
      },
      title: "See your progress at a glance",
      lines: [
        "Profile, then <b>Progress and goals</b>: workouts, weight lifted and new PRs for the last month, 3 months, year or all time.",
        "Every exercise you train is listed with its trend. Tap one, then <b>drag along its chart</b> to see any session."
      ],
      action: "See my progress", go: "progress"
    },
    {
      art: function () {
        return '<span class="news-chips" aria-hidden="true"><b>Plank</b><span>Hold</span></span>';
      },
      title: "Abs, built in",
      lines: [
        "On the Log screen, tap <b>+ Add Abs</b> and pick what you’re doing. Each comes in with last time’s numbers, as a circuit.",
        "Progress keeps them together under <b>Abs</b>."
      ],
      action: "Add abs", go: "abs"
    },
    {
      art: function () { return sparkImg("news"); },
      title: "Spark follows the chat",
      lines: [
        "Change a plan in your own words, like <b>“add abs after the back day”</b>, and Spark updates that day instead of starting over.",
        "It names your workouts too, and can plan a 4-week block toward a race."
      ],
      action: "Try Spark", go: "pal"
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
        else if (go === "progress") activateTab("progress");
        else if (go === "abs") { activateTab("log"); var b = document.getElementById("add-abs-btn"); if (b && !b.hidden) b.click(); }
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
