/**
 * Settings and account: preferences, notifications and sign-in.
 */

import {
  cloudEnabled, currentUser, deleteAccount, deleteAccountPreview, disablePush, enablePush, pushEnabled, pushPermission,
  pushSupport, signIn, signOut, signUp, syncNow, syncStatus, USERNAME_RULE
} from "./store.js";
import {
  activateTab, applyTheme, closeListSheet, currentTab, defaultWeightMode, equipmentList, esc, findUser,
  isCustomEquipment, openConfirm, openListSheet, persist,
  showToast, state, STORAGE_KEY, titleCase, weightModeOf
} from "./core.js";
import { renderHome } from "./home.js";
import { openTour } from "./tour.js";
import { openNews } from "./news.js";
import { liveBlockHtml, wireLive } from "./live.js";
import { draft, editDraft, renderEditModal, renderLog } from "./log.js";
import { openRename, openUsername, renderProfile } from "./profile.js";

/* ----------------------------- settings ----------------------------- */

function stepperHtml(id, label, value, suffix) {
  return '<div class="param-row">' +
    '<span class="param-label">' + label + '</span>' +
    '<div class="goal-stepper">' +
      '<button class="goal-btn" data-step="' + id + ':-1" aria-label="Decrease">&minus;</button>' +
      '<span class="goal-value">' + value + (suffix || "") + '</span>' +
      '<button class="goal-btn" data-step="' + id + ':1" aria-label="Increase">+</button>' +
    '</div></div>';
}

/* The equipment rails are drawn into the log and edit screens, so a change
   made in Settings has to reach them -- otherwise you close Settings and the
   rail is still showing what you just hid. */
function refreshEquipmentRails(removed) {
  [draft, editDraft].forEach(function (d) {
    if (!d || !d.exercises) return;
    d.exercises.forEach(function (blk) {
      if (removed && blk.equipment === removed) blk.equipment = null;
    });
  });
  renderLog();
  if (document.getElementById("edit-modal-overlay").classList.contains("open")) renderEditModal();
}

/* ---- one piece of equipment: its name, how its weight counts, hide or delete ----
   "Load style" is how a number in the weight box becomes the weight lifted:
   2 dumbbells of 50 lb are 100 lb; a 45 lb plate on each side is 90 lb. */
var PENCIL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
  'stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>';
var LOAD_STYLES = [
  { id: "total",   label: "Total",          help: "The number is the whole weight: 135 is 135 lb." },
  { id: "perSide", label: "Per side",       help: "Plates on each side: 45 a side counts as 90 lb." },
  { id: "perHand", label: "Per hand",       help: "One in each hand: two 50s count as 100 lb." },
  { id: "added",   label: "Added",          help: "Weight added to your body, like a dip belt. Blank is bodyweight only." },
  { id: "none",    label: "No weight",      help: "No weight box at all, just reps or time." }
];

/* Renames reach everything that names it: past sessions, the workout you're
   logging, the one you're editing, and any planned workout. */
function renameEquipment(from, to) {
  var st = state.settings;
  st.customEquipment = st.customEquipment.map(function (x) { return x === from ? to : x; });
  st.hiddenEquipment = (st.hiddenEquipment || []).map(function (x) { return x === from ? to : x; });
  if (st.equipmentModes && st.equipmentModes[from]) {
    st.equipmentModes[to] = st.equipmentModes[from];
    delete st.equipmentModes[from];
  }
  var fix = function (blocks) {
    (blocks || []).forEach(function (blk) { if (blk.equipment === from) blk.equipment = to; });
  };
  state.workouts.forEach(function (w) { if (w.userId === state.me.id) fix(w.exercises); });
  fix(draft && draft.exercises);
  fix(editDraft && editDraft.exercises);
  (st.plans || []).forEach(function (p) { fix(p.exercises); });
}

function openEquipmentEditor(name) {
  var custom = isCustomEquipment(name);
  var hidden = (state.settings.hiddenEquipment || []).indexOf(name) !== -1;
  var mode = weightModeOf(name);
  var used = state.workouts.filter(function (w) {
    return w.userId === state.me.id && w.exercises.some(function (b) { return b.equipment === name; });
  }).length;
  var styleHelp = function (id) { return LOAD_STYLES.filter(function (s) { return s.id === id; })[0].help; };

  var el = openListSheet("Equipment", '<div class="equip-editor">' +
    (custom
      ? '<label class="field-label" for="equip-name">Name</label>' +
        '<input type="text" id="equip-name" value="' + esc(name) + '" autocomplete="off" maxlength="30">'
      : '<div class="equip-fixed"><strong>' + esc(name) + '</strong><span>Built in: its name can&rsquo;t change</span></div>') +
    '<label class="field-label">How the weight counts</label>' +
    '<div class="segmented load-styles" role="radiogroup" aria-label="How the weight counts">' +
      LOAD_STYLES.map(function (s) {
        return '<button type="button" class="seg-btn' + (s.id === mode ? " selected" : "") + '" role="radio" aria-checked="' +
          (s.id === mode) + '" data-load="' + s.id + '">' + s.label + '</button>';
      }).join("") +
    '</div>' +
    '<p class="setting-help" id="load-help">' + esc(styleHelp(mode)) + '</p>' +
    (used ? '<p class="setting-help">Used in ' + used + (used === 1 ? " session" : " sessions") +
      '. A new name or load style applies to those too.</p>' : '') +
    '<button class="btn btn-primary btn-block" id="equip-save">Save</button>' +
    (custom
      ? '<button class="btn-danger-text equip-delete" id="equip-delete">Delete ' + esc(name) + '</button>'
      : '<button class="btn btn-ghost btn-block equip-hide" id="equip-hide">' +
          (hidden ? "Show it on the rail again" : "Hide it from the rail") + '</button>') +
  '</div>');

  var chosen = mode;
  el.querySelectorAll("[data-load]").forEach(function (b) {
    b.addEventListener("click", function () {
      chosen = b.getAttribute("data-load");
      el.querySelectorAll("[data-load]").forEach(function (x) {
        x.classList.toggle("selected", x === b);
        x.setAttribute("aria-checked", x === b ? "true" : "false");
      });
      el.querySelector("#load-help").textContent = styleHelp(chosen);
    });
  });

  el.querySelector("#equip-save").addEventListener("click", function () {
    var st = state.settings;
    var finalName = name;
    if (custom) {
      var typed = titleCase(el.querySelector("#equip-name").value);
      if (!typed) { showToast("Give it a name."); return; }
      if (typed !== name) {
        var taken = equipmentList(true).filter(function (x) {
          return x !== name && x.toLowerCase() === typed.toLowerCase();
        })[0];
        if (taken) { showToast("\"" + taken + "\" is already on the list."); return; }
        renameEquipment(name, typed);
        finalName = typed;
      }
    }
    st.equipmentModes = st.equipmentModes || {};
    if (chosen === defaultWeightMode(finalName)) delete st.equipmentModes[finalName];
    else st.equipmentModes[finalName] = chosen;
    persist();
    closeListSheet();
    renderSettings();
    refreshEquipmentRails(null);
    renderHome();
    showToast(finalName !== name ? "Renamed to " + finalName + "." : "Saved " + finalName + ".");
  });

  var del = el.querySelector("#equip-delete");
  if (del) del.addEventListener("click", function () {
    openConfirm({
      title: "Delete " + name + "?",
      body: used
        ? "It comes off the rail. The " + used + (used === 1 ? " session" : " sessions") + " already logged with it keep the name."
        : "It comes off the rail.",
      confirmLabel: "Delete",
      onConfirm: function () {
        var st = state.settings;
        st.customEquipment = st.customEquipment.filter(function (x) { return x !== name; });
        st.hiddenEquipment = (st.hiddenEquipment || []).filter(function (x) { return x !== name; });
        persist();
        closeListSheet();
        renderSettings();
        refreshEquipmentRails(name);
        showToast("Deleted " + name + ".");
      }
    });
  });
  var hide = el.querySelector("#equip-hide");
  if (hide) hide.addEventListener("click", function () {
    var off = state.settings.hiddenEquipment = state.settings.hiddenEquipment || [];
    var at = off.indexOf(name);
    if (at === -1) off.push(name); else off.splice(at, 1);
    persist();
    closeListSheet();
    renderSettings();
    refreshEquipmentRails(at === -1 ? name : null);
    showToast(at === -1 ? name + " is hidden from the rail." : name + " is back on the rail.");
  });
}

/* Your identity lives in two places once state has been through storage. */
export function updateMe(field, value) {
  state.me[field] = value;
  var mirror = findUser(state.me.id);
  if (mirror) mirror[field] = value;
  persist();
}

/* Square-cropped and scaled down before it is stored: a phone photo
   straight from the camera would be megabytes, and browser storage is
   a few. 256px is plenty for a 46px circle on a retina screen. */
function setAvatarFromFile(file) {
  if (!file) return;
  var reader = new FileReader();
  reader.onerror = function () { showToast("Couldn't read that image."); };
  reader.onload = function () {
    var img = new Image();
    img.onerror = function () { showToast("That file isn't an image."); };
    img.onload = function () {
      var size = 256;
      var side = Math.min(img.width, img.height);
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      canvas.getContext("2d").drawImage(
        img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      var data;
      try { data = canvas.toDataURL("image/jpeg", 0.82); }
      catch (e) { showToast("Couldn't read that image."); return; }
      updateMe("avatar", data);
      renderProfile();
      renderHome();
      showToast("Photo updated.");
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

export function renderSettings() {
  var el = document.getElementById("settings-body");
  var st = state.settings;
  var mode = st.streakMode;



  var params = "";
  if (mode === "weekly") {
    params = stepperHtml("weeklyGoal", "Workouts per week", st.weeklyGoal, "/wk");
  } else if (mode === "custom") {
    params = stepperHtml("customCount", "Workouts", st.customCount) +
      stepperHtml("customDays", "Every", st.customDays, " days");
  }

  var hidden = st.hiddenEquipment || [];
  var theme = st.theme === "dark" ? "dark" : "light";

  var modeHelp = {
    weekly: "Counts Sunday-Saturday weeks that hit your target. Rest days never break it.",
    daily: "Counts consecutive days trained. Strict -- a single rest day resets it.",
    custom: "Counts rolling windows that hit your target. Good for a flexible schedule."
  }[mode];

  el.innerHTML =
    '<div>' +
      accountBlockHtml() +
      notifyBlockHtml() +
      liveBlockHtml() +
      '<div class="setting-block">' +
        '<label class="field-label">Equipment</label>' +
        '<div class="equip-wrap">' +
          equipmentList(true).map(function (eq) {
            return '<button class="equip-btn' + (isCustomEquipment(eq) ? "" : " is-builtin") +
                (hidden.indexOf(eq) !== -1 ? " is-off" : "") + '" data-edit-equip="' + esc(eq) + '">' +
              esc(eq) + '<span class="equip-edit" aria-hidden="true">' + PENCIL_SVG + '</span></button>';
          }).join("") +
        '</div>' +
        '<div class="equip-add">' +
          '<input type="text" id="set-equip" placeholder="Add your own">' +
          '<button class="btn btn-ghost" data-add-equip="1">Add</button>' +
        '</div>' +
        '<p class="setting-help">Tap one to rename it, change how its weight counts, hide it or delete it. ' +
          'The rail only shows on Reps.</p>' +
      '</div>' +

      '<div class="setting-block">' +
        '<label class="field-label">Appearance</label>' +
        '<div class="segmented">' +
          [["light", "Light"], ["dark", "Dark"]].map(function (o) {
            return '<button class="seg-btn' + (theme === o[0] ? " selected" : "") +
              '" data-theme-set="' + o[0] + '">' + o[1] + '</button>';
          }).join("") +
        '</div>' +
      '</div>' +

      '<div class="setting-block">' +
        '<label class="field-label">Weight in</label>' +
        '<div class="segmented">' +
          [["lb", "Pounds (lb)"], ["kg", "Kilograms (kg)"]].map(function (o) {
            return '<button class="seg-btn' + ((st.unit === "kg" ? "kg" : "lb") === o[0] ? " selected" : "") +
              '" data-unit-set="' + o[0] + '">' + o[1] + '</button>';
          }).join("") +
        '</div>' +
        '<p class="setting-help">New sets and goals start in this unit. You can still switch any single set.</p>' +
      '</div>' +

      '<div class="setting-block">' +
        '<label class="field-label">Streak counted by</label>' +
        '<div class="segmented">' +
          ["weekly", "daily", "custom"].map(function (m) {
            return '<button class="seg-btn' + (mode === m ? " selected" : "") + '" data-mode="' + m + '">' +
              m.charAt(0).toUpperCase() + m.slice(1) + '</button>';
          }).join("") +
        '</div>' +
        params +
        '<p class="setting-help">' + modeHelp + '</p>' +
      '</div>' +

      /* Help: the tour and what's new, apart from the everyday settings. */
      '<div class="settings-data">' +
        '<button class="settings-row" id="open-tour">' +
          '<span class="settings-row-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><circle cx="12" cy="16.6" r=".6" fill="currentColor"/></svg></span>' +
          '<span class="person-body"><span class="person-name">Take the tour</span>' +
            '<span class="person-sub">How to log, add equipment, friends and gyms</span></span>' +
          '<span class="chevron">&rsaquo;</span>' +
        '</button>' +
        '<button class="settings-row" id="open-news" style="margin-top:8px;">' +
          '<span class="settings-row-icon"><img class="spark-img is-xs" src="spark.svg" alt="" width="120" height="120" style="margin:0;width:20px"></span>' +
          '<span class="person-body"><span class="person-name">What\u2019s new</span>' +
            '<span class="person-sub">Spark, planned workouts, equipment</span></span>' +
          '<span class="chevron">&rsaquo;</span>' +
        '</button>' +
      '</div>' +
    '</div>';

  wireAccount(el);
  wireNotify(el);
  wireLive(el);
  el.querySelector("#open-tour").addEventListener("click", openTour);
  el.querySelector("#open-news").addEventListener("click", openNews);

  var equipInput = el.querySelector("#set-equip");
  el.querySelector("[data-add-equip]").addEventListener("click", function () {
    var v = titleCase(equipInput.value);
    if (!v) return;
    var taken = equipmentList().filter(function (x) {
      return x.toLowerCase() === v.toLowerCase();
    })[0];
    if (taken) { showToast("\"" + taken + "\" is already on the list."); return; }
    state.settings.customEquipment.push(v);
    persist();
    renderSettings();
    refreshEquipmentRails(null);
  });
  el.querySelectorAll("[data-edit-equip]").forEach(function (btn) {
    btn.addEventListener("click", function () { openEquipmentEditor(btn.getAttribute("data-edit-equip")); });
  });
  el.querySelectorAll("[data-unit-set]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.settings.unit = btn.getAttribute("data-unit-set");
      persist();
      renderSettings();
    });
  });
  el.querySelectorAll("[data-theme-set]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.settings.theme = btn.getAttribute("data-theme-set");
      persist();
      applyTheme();
      renderSettings();
    });
  });

  el.querySelectorAll("[data-mode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.settings.streakMode = btn.getAttribute("data-mode");
      persist();
      renderSettings();
      renderHome();
    });
  });

  el.querySelectorAll("[data-step]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var parts = btn.getAttribute("data-step").split(":");
      var key = parts[0], delta = Number(parts[1]);
      var limits = { weeklyGoal: [1, 7], customCount: [1, 30], customDays: [2, 60] };
      var lo = limits[key][0], hi = limits[key][1];
      state.settings[key] = Math.min(hi, Math.max(lo, state.settings[key] + delta));
      persist();
      renderSettings();
      renderHome();
    });
  });
}

/* ----------------------------- notifications ----------------------------- */

/* One switch. On an iPhone it only works from the Home Screen app, so in
   Safari it explains how to get there instead of failing quietly. */
function notifyBlockHtml() {
  if (!cloudEnabled() || !currentUser()) return "";
  var support = pushSupport();
  var denied = pushPermission() === "denied";
  var help = support === "needs-install"
    ? 'Notifications only work in the Home Screen app. In Safari tap <strong>Share</strong> \u2192 ' +
      '<strong>Add to Home Screen</strong>, then open GymSocial from your Home Screen and turn this on.'
    : support === "unsupported"
      ? "This browser can't receive notifications."
      : denied
        ? 'Notifications are blocked for GymSocial. Turn them back on in iPhone ' +
          '<strong>Settings \u2192 Notifications \u2192 GymSocial</strong>.'
        : "When friends log a workout, react to yours, or send you a friend request.";
  var usable = support === "ok" && !denied;
  return '<div class="setting-block">' +
    '<div class="switch-row">' +
      '<label class="field-label" for="notify-switch" style="margin:0;">Notifications</label>' +
      '<button class="switch" id="notify-switch" role="switch" aria-checked="false"' +
        (usable ? '' : ' disabled') + '><span></span></button>' +
    '</div>' +
    '<p class="setting-help" id="notify-help">' + help + '</p>' +
  '</div>';
}

/* Right after a save is when a nudge makes sense: you just logged, and
   notifications are how you'd hear that a friend did. Asked at most once
   a week, and never once they're on, blocked, or impossible here. */
var NOTIFY_ASK_KEY = "gymsocial_notify_asked";

export function maybeAskNotifications() {
  if (!cloudEnabled() || !currentUser()) return;
  if (pushSupport() !== "ok" || pushPermission() === "denied") return;
  var last = 0;
  try { last = Number(localStorage.getItem(NOTIFY_ASK_KEY)) || 0; } catch (e) { return; }
  if (Date.now() - last < 7 * 24 * 3600 * 1000) return;
  pushEnabled().then(function (on) {
    if (on) return;
    try { localStorage.setItem(NOTIFY_ASK_KEY, String(Date.now())); } catch (e) { /* ask again later */ }
    setTimeout(function () {
      openConfirm({
        title: "Want notifications?",
        body: "Get a heads-up when your friends log a workout or react to yours.",
        confirmLabel: "Yes, turn on",
        cancelLabel: "Not now",
        danger: false,
        // straight from the tap: iPhone only shows the permission prompt then
        onConfirm: function () {
          enablePush()
            .then(function () { showToast("Notifications on."); })
            .catch(function (err) {
              var m = err && err.message;
              if (m === "denied") showToast("Notifications are blocked. Turn them on in iPhone Settings.");
              else if (m !== "dismissed") showToast(m || "Couldn't turn on notifications.");
            });
        }
      });
    }, 600);
  }).catch(function () { /* not worth bothering anyone over */ });
}

function wireNotify(el) {
  var sw = el.querySelector("#notify-switch");
  if (!sw) return;
  var set = function (on) { sw.setAttribute("aria-checked", on ? "true" : "false"); };
  if (!sw.disabled) pushEnabled().then(set).catch(function () { set(false); });

  sw.addEventListener("click", function () {
    var turningOn = sw.getAttribute("aria-checked") !== "true";
    sw.disabled = true;
    // enablePush asks for permission first thing: iOS only allows that
    // straight from a tap, so nothing async may come before it
    (turningOn ? enablePush() : disablePush())
      .then(function () {
        set(turningOn);
        showToast(turningOn ? "Notifications on." : "Notifications off.");
      })
      .catch(function (err) {
        var m = err && err.message;
        if (m === "denied") renderSettings();     // swaps in the "blocked" help
        else if (m === "dismissed") showToast("Notifications stay off.");
        else showToast(m || "Couldn't change notifications.");
      })
      .then(function () { if (document.body.contains(sw)) sw.disabled = false; });
  });
}

/* ----------------------------- account ----------------------------- */

export function syncLine() {
  var st = syncStatus();
  if (st.status === "syncing") return "Syncing\u2026";
  if (st.status === "offline") return "Offline \u2014 changes will sync when you're back online.";
  if (st.status === "error") return "Couldn't sync. Tap Sync now to try again.";
  if (st.status === "synced" && st.lastSynced) {
    var mins = Math.round((Date.now() - st.lastSynced) / 60000);
    return "Synced " + (mins < 1 ? "just now" : mins + " min ago") + ".";
  }
  return "";
}

function accountBlockHtml() {
  if (!cloudEnabled()) return "";
  var user = currentUser();
  if (user) {
    return '<div class="setting-block">' +
      '<label class="field-label">Account</label>' +
      '<div class="account-row">' +
        '<span class="account-label">Signed in as</span>' +
        '<strong class="account-value">@' + esc(state.me.handle || "") + '</strong>' +
        '<button class="account-edit" id="account-username">Change</button>' +
      '</div>' +
      '<div class="account-row">' +
        '<span class="account-label">Display name</span>' +
        '<strong class="account-value">' +
          (state.me.name && state.me.name !== "You" ? esc(state.me.name) : '<span class="is-unset">Not set</span>') +
        '</strong>' +
        '<button class="account-edit" id="account-name">Change</button>' +
      '</div>' +
      '<p class="setting-help" id="sync-line" style="margin-top:4px;">' + esc(syncLine()) + '</p>' +
      '<div class="action-row" style="margin-bottom:0;">' +
        '<button class="btn btn-ghost" id="sync-now-btn">Sync now</button>' +
        '<button class="btn btn-ghost" id="sign-out-btn">Sign out</button>' +
      '</div>' +
      '<button class="btn-danger-text account-delete" id="delete-account-btn">Delete account</button>' +
    '</div>';
  }
  return '<div class="setting-block">' +
    '<label class="field-label">Account</label>' +
    '<p class="setting-help" style="margin-top:0;">Sign in to back up your workouts, use them on any phone, and see your friends.</p>' +
    '<div class="action-row" style="margin-bottom:0;">' +
      '<button class="btn btn-primary" data-open-auth="signin">Sign in</button>' +
      '<button class="btn btn-ghost" data-open-auth="signup">Create account</button>' +
    '</div>' +
  '</div>';
}

/* ----------------------------- sign-in page ----------------------------- */

/* A full screen of its own rather than a form in Settings: it is the first
   thing a friend sees when you send them the link. */
var authMode = "signin";

function setAuthMode(mode) {
  authMode = mode;
  var up = mode === "signup";
  document.getElementById("auth-title").textContent = up ? "Create your account" : "Welcome back";
  document.getElementById("auth-sub").textContent = up
    ? "Log your workouts and see when your friends train."
    : "Sign in to see your friends and sync your workouts.";
  document.getElementById("auth-submit").textContent = up ? "Create account" : "Sign in";
  document.getElementById("auth-password").setAttribute("autocomplete", up ? "new-password" : "current-password");
  document.getElementById("auth-switch").innerHTML = up
    ? 'Already have an account? <button type="button" data-auth-mode="signin">Sign in</button>'
    : 'New to GymSocial? <button type="button" data-auth-mode="signup">Create an account</button>';
  document.querySelectorAll(".auth-tabs [data-auth-mode]").forEach(function (b) {
    b.classList.toggle("is-on", b.getAttribute("data-auth-mode") === mode);
  });
  authNote("");
}

export function authNote(text, ok) {
  var n = document.getElementById("auth-note");
  n.textContent = text;
  n.classList.toggle("is-ok", !!ok);
}

export function openAuth(mode) {
  setAuthMode(mode || "signin");
  document.getElementById("auth-page").hidden = false;
  document.body.classList.add("auth-open");
}

function closeAuth() {
  document.getElementById("auth-page").hidden = true;
  document.body.classList.remove("auth-open");
  document.getElementById("auth-password").value = "";
}

/* Delete account: says what goes, asks for the password, then it's gone.
   The App Store requires it for any app with accounts. */
function openDeleteAccount() {
  var handle = "@" + (state.me.handle || "you");
  var el = openListSheet("Delete account", '<div class="delete-account" id="del-body">' + skeletonLine() + '</div>');
  var body = el.querySelector("#del-body");
  deleteAccountPreview().then(function (info) {
    if (!document.body.contains(body)) return;
    var n = Number(info && info.workouts) || 0;
    body.innerHTML =
      '<p class="delete-lead">This deletes <b>' + esc(handle) + '</b> and everything in it, for good:</p>' +
      '<ul class="delete-list">' +
        '<li>' + n + (n === 1 ? ' workout, with its sets and photo' : ' workouts, with their sets and photos') + '</li>' +
        '<li>Your comments, reactions and tags</li>' +
        '<li>Your friends and friend requests</li>' +
        '<li>Your settings, plans and what Spark remembers</li>' +
      '</ul>' +
      '<p class="setting-help">Gyms you added to the map stay for everyone else, without your name. ' +
        'Friends who copied one of your exercises keep their workouts. This can\u2019t be undone.</p>' +
      '<label class="field-label" for="del-password">Enter your password to confirm</label>' +
      '<input type="password" id="del-password" autocomplete="current-password" placeholder="Password">' +
      '<p class="setting-help delete-note" id="del-note" role="alert"></p>' +
      '<button class="btn btn-danger btn-block" id="del-go">Delete my account</button>' +
      '<button class="btn btn-ghost btn-block" id="del-cancel">Keep my account</button>';
    var pw = body.querySelector("#del-password");
    var go = body.querySelector("#del-go");
    var note = body.querySelector("#del-note");
    body.querySelector("#del-cancel").addEventListener("click", closeListSheet);
    var run = function () {
      if (!pw.value) { note.textContent = "Enter your password."; pw.focus(); return; }
      go.disabled = true;
      go.textContent = "Deleting\u2026";
      note.textContent = "";
      deleteAccount(pw.value, STORAGE_KEY).catch(function (err) {
        go.disabled = false;
        go.textContent = "Delete my account";
        note.textContent = err.message || "Couldn\u2019t delete your account. Try again.";
        if (err.code === "password") { pw.value = ""; pw.focus(); }
      });
    };
    go.addEventListener("click", run);
    pw.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); run(); } });
  }, function (err) {
    if (!document.body.contains(body)) return;
    body.innerHTML = '<p class="delete-lead">' + esc(err.code === "missing"
      ? "Deleting your account isn\u2019t available just yet. Try again soon."
      : err.message || "Couldn\u2019t reach your account. Try again.") + '</p>' +
      '<button class="btn btn-ghost btn-block" id="del-cancel">Close</button>';
    body.querySelector("#del-cancel").addEventListener("click", closeListSheet);
  });
}

function skeletonLine() {
  return '<p class="setting-help">Checking your account\u2026</p>';
}

function wireAccount(el) {
  var delBtn = el.querySelector("#delete-account-btn");
  if (delBtn) delBtn.addEventListener("click", openDeleteAccount);
  var uBtn = el.querySelector("#account-username");
  if (uBtn) uBtn.addEventListener("click", openUsername);
  var nBtn = el.querySelector("#account-name");
  if (nBtn) nBtn.addEventListener("click", openRename);

  var nowBtn = el.querySelector("#sync-now-btn");
  if (nowBtn) nowBtn.addEventListener("click", function () { syncNow(); });

  var outBtn = el.querySelector("#sign-out-btn");
  if (outBtn) outBtn.addEventListener("click", function () {
    openConfirm({
      title: "Sign out?",
      body: "Your synced workouts stay in your account. This phone's copy is cleared \u2014 sign back in to get it back.",
      confirmLabel: "Sign out",
      onConfirm: function () {
        syncNow().then(function () {
          var st = syncStatus().status;
          if (st === "error" || st === "offline") {
            // a stuck sync shouldn't trap you in an account
            openConfirm({
              title: "Sign out anyway?",
              body: "Some changes on this phone haven't synced and will be lost.",
              confirmLabel: "Sign out anyway",
              onConfirm: function () { signOut(STORAGE_KEY); }
            });
            return;
          }
          signOut(STORAGE_KEY);
        });
      }
    });
  });
}

/* ----------------------------- settings sheet ----------------------------- */

/* The menu button is a toggle: it opens Settings, and pressing it again
   puts you back on whatever screen you came from rather than on Home. */
var settingsReturnTo = "home";

export function openSettings() {
  if (currentTab === "settings") {
    activateTab(settingsReturnTo || "home");
    return;
  }
  settingsReturnTo = currentTab;
  activateTab("settings");
}

/* ----------------------------- startup -----------------------------
   What this file does once, when the app opens: wire up its buttons and
   set its starting values. app.js calls these in a fixed order. */

export function startSettings1() {
  document.addEventListener("click", function (e) {
    var opener = e.target.closest("[data-open-auth]");
    if (opener) { openAuth(opener.getAttribute("data-open-auth")); return; }
    var switcher = e.target.closest("#auth-page [data-auth-mode]");
    if (switcher) setAuthMode(switcher.getAttribute("data-auth-mode"));
  });
  document.getElementById("auth-close").addEventListener("click", closeAuth);
  document.getElementById("auth-show").addEventListener("click", function () {
    var pw = document.getElementById("auth-password");
    var show = pw.type === "password";
    pw.type = show ? "text" : "password";
    this.textContent = show ? "Hide" : "Show";
  });
  document.getElementById("auth-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = document.getElementById("auth-email").value.trim().toLowerCase();
    var pw = document.getElementById("auth-password").value;
    var btn = document.getElementById("auth-submit");
    if (!email || !pw) { authNote("Enter your username and a password."); return; }
    if (authMode === "signup" && !USERNAME_RULE.test(email.replace(/^@/, ""))) {
      authNote("Usernames are 3\u201320 lowercase letters, numbers, _ or .");
      return;
    }
    if (authMode === "signup" && pw.length < 6) { authNote("Use at least 6 characters for your password."); return; }
    btn.disabled = true;
    authNote("");
    var done = function () { btn.disabled = false; };

    if (authMode === "signin") {
      signIn(email, pw)
        .then(function () {
          done();
          closeAuth();
          showToast("Signed in. Syncing your workouts.");
          activateTab(currentTab === "settings" ? "settings" : currentTab);
        })
        .catch(function (err) { done(); authNote(err.message || "Couldn't sign in."); });
    } else {
      signUp(email, pw)
        .then(function (needsConfirm) {
          done();
          if (needsConfirm) {
            setAuthMode("signin");
            authNote("Account made, but Supabase still wants email confirmation. Turn off \u201cConfirm email\u201d in its settings.");
          } else {
            closeAuth();
            showToast("Account created. Syncing your workouts.");
            activateTab(currentTab);
          }
        })
        .catch(function (err) { done(); authNote(err.message || "Couldn't create the account."); });
    }
  });
}

export function startSettings2() {
  document.getElementById("avatar-input").addEventListener("change", function (e) {
    setAvatarFromFile(e.target.files && e.target.files[0]);
    e.target.value = "";          // so picking the same file twice still fires
  });
}

export function startSettings3() {
  document.getElementById("open-settings").addEventListener("click", openSettings);
  // just deleted an account: say so once, on the fresh start
  try {
    if (sessionStorage.getItem("gymsocial_deleted")) {
      sessionStorage.removeItem("gymsocial_deleted");
      setTimeout(function () { showToast("Your account was deleted."); }, 600);
    }
  } catch (e) { /* storage blocked */ }
}
