"use strict";
/* Shorts Studio web app. Routes: #/  #/new  #/a/<id>  #/a/<id>/settings  #/a/<id>/runs */

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (iso) => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
const fmtSize = (b) => !b ? "" : b > 1e9 ? (b / 1e9).toFixed(1) + " GB" : b > 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.round(b / 1e3) + " KB";
const ago = (iso) => {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " d ago";
};
const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
const setPath = (o, p, v) => {
  const ks = p.split(".");
  let cur = o;
  ks.slice(0, -1).forEach((k) => { if (typeof cur[k] !== "object" || cur[k] === null || Array.isArray(cur[k])) cur[k] = {}; cur = cur[k]; });
  cur[ks[ks.length - 1]] = v;
};
const PLATFORMS = [["youtube", "YouTube", "YT"], ["instagram", "Instagram", "IG"], ["facebook", "Facebook", "FB"]];
const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({
  name: "Shorts Studio",
  description: "Lets the Shorts Studio web app manage my video accounts.",
  expires_in: "366",
  contents: "write",
  actions: "write",
}).toString();

function toast(msg, bad = false) {
  const t = document.createElement("div");
  t.className = "toast" + (bad ? " bad" : "");
  t.textContent = msg;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), bad ? 8000 : 3500);
}
const view = () => $("#view");
const banners = (errs) => (errs || []).map((e) => `<div class="banner">${esc(e)}</div>`).join("");

// Never run (or ask for a token) inside someone else's frame.
const FRAMED = (() => { try { return window.top !== window.self; } catch (e) { return true; } })();

// ---------------------------------------------------------------- state + routing
let STATE = null;
let ROUTE = [];
let ACTIVITY = {}; // account id -> { phase, run, job, videos } for videos being made right now
const PENDING = {}; // account id -> { since, count, audienceLabel } right after "Make now", until the run shows up

async function loadState(refresh = false) {
  const first = !STATE;
  STATE = await Studio.state(refresh);
  renderTopbar();
  if (first) refreshActivity(); // show anything already being made as soon as the app opens
}
const account = (id) => STATE.accounts.find((a) => a.id === id);

function renderTopbar() {
  const on = Studio.connected() && STATE;
  $$(".needs-auth").forEach((el) => { el.hidden = !on; });
  if (!on) return;
  const current = ROUTE[0] === "a" ? ROUTE[1] : "";
  $("#switcher").innerHTML = `<option value="">All accounts</option>` + STATE.accounts.map((a) =>
    `<option value="${esc(a.id)}" ${a.id === current ? "selected" : ""}>${esc(a.name)}${a.enabled ? "" : " (off)"}</option>`).join("");
}

async function route(keepScroll = false) {
  ROUTE = (location.hash.slice(1) || "/").split("/").filter(Boolean);
  if (FRAMED) {
    view().innerHTML = `<div class="card setup"><h1>Open Shorts Studio in its own tab</h1><p><a href="${esc(location.href)}" target="_top" rel="noopener">Open it here</a>.</p></div>`;
    return;
  }
  if (!Studio.connected()) return viewSetup();
  if (!STATE) {
    view().innerHTML = `<p class="muted">Loading your accounts from GitHub…</p>`;
    try { await loadState(); } catch (e) { return handleError(e); }
  }
  renderTopbar();
  if (!keepScroll) window.scrollTo(0, 0);
  try {
    if (!ROUTE.length) return viewOverview();
    if (ROUTE[0] === "new") return viewNew();
    if (ROUTE[0] === "a" && ROUTE[1]) {
      if (!account(ROUTE[1])) { await loadState(true); if (!account(ROUTE[1])) { location.hash = "#/"; return; } }
      const tab = ROUTE[2] || "videos";
      if (tab === "settings") return await viewSettings(ROUTE[1]);
      if (tab === "runs") return viewRuns(ROUTE[1]);
      return await viewVideos(ROUTE[1]);
    }
    location.hash = "#/";
  } catch (e) {
    handleError(e);
  }
}

function handleError(e) {
  if (e && e.status === 401) {
    Studio.signOut();
    STATE = null;
    renderTopbar();
    return viewSetup(e.message);
  }
  view().innerHTML = `<div class="banner bad">${esc(e && e.message ? e.message : e)}</div>
    <button class="btn" id="retry">Try again</button>`;
  $("#retry")?.addEventListener("click", async () => { STATE = null; route(); });
}

// ---------------------------------------------------------------- setup / sign in
function viewSetup(message = "") {
  renderTopbar();
  view().innerHTML = `
    <div class="card setup">
      <h1>Connect Shorts Studio</h1>
      <p class="muted">Shorts Studio runs entirely in your browser. It reads and saves your accounts, videos and history
        in your private GitHub repository using a token you create. The token stays in this browser and is only ever
        sent to GitHub.</p>
      ${message ? `<div class="banner bad">${esc(message)}</div>` : ""}
      <h2>1. Create a token (one time per device, about 2 minutes)</h2>
      <ol class="steps">
        <li><a class="btn primary" href="${esc(TOKEN_URL)}" target="_blank" rel="noopener">Open GitHub's token page</a>
          (sign in to GitHub if asked). The name, expiry and permissions are filled in for you.</li>
        <li>Under <b>Repository access</b>, choose <b>Only select repositories</b> and pick your videos repository.</li>
        <li>Under <b>Permissions</b>, check that <b>Contents</b> and <b>Actions</b> both say <b>Read and write</b>.</li>
        <li>Click <b>Generate token</b>, then copy the token (it starts with <code>github_pat_</code>).</li>
      </ol>
      <h2>2. Connect</h2>
      <form id="connect" class="connect-form" autocomplete="off">
        <div class="field"><label for="c-repo">Your videos repository</label>
          <input type="text" id="c-repo" placeholder="your-name/finance-shorts" value="${esc(Studio.lastRepo())}" spellcheck="false">
          <div class="help">owner/name, exactly as in the repository's GitHub address.</div></div>
        <div class="field"><label for="c-token">GitHub token</label>
          <input type="password" id="c-token" placeholder="github_pat_…" spellcheck="false"></div>
        <label class="check"><input type="checkbox" id="c-remember" checked> Remember on this device (untick on shared computers)</label>
        <div class="row-flex"><button class="btn primary" type="submit" id="c-go">Connect</button></div>
      </form>
      <p class="muted small">To download videos, also be signed in to github.com in this browser: downloads come straight from your private repository.</p>
    </div>`;
  $("#connect").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("#c-go");
    btn.disabled = true; btn.textContent = "Connecting…";
    try {
      await Studio.connect($("#c-repo").value, $("#c-token").value, $("#c-remember").checked);
      $("#c-token").value = "";
      STATE = null;
      toast("Connected");
      location.hash = "#/";
      route();
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false; btn.textContent = "Connect";
    }
  });
}

// ---------------------------------------------------------------- shared bits
function jobBadge(j) {
  if (!j) return '<span class="badge b-neutral">No runs yet</span>';
  if (j.status !== "completed") return `<span class="badge b-info">${j.status === "queued" ? "Queued" : "Running"}</span>`;
  if (j.conclusion === "success") return '<span class="badge b-ok">Succeeded</span>';
  if (j.conclusion === "cancelled" || j.conclusion === "skipped") return `<span class="badge b-neutral">${esc(j.conclusion)}</span>`;
  return '<span class="badge b-bad">Failed</span>';
}

function accountHead(acc, tab) {
  return `
  <div class="page-head">
    <h1>${esc(acc.name)}</h1>
    <span class="badge ${acc.enabled ? "b-ok" : "b-neutral"}">${acc.enabled ? "On: daily" : "Off"}</span>
    <span class="muted small">${esc(acc.niche || "")} · ${esc(acc.language || "")}</span>
    <span class="spacer"></span>
    <button class="btn primary" id="gen">▶ Make now</button>
  </div>
  ${acc.problems.length ? `<div class="banner bad">Settings need fixing before this account can run: ${esc(acc.problems.join("; "))}</div>` : ""}
  <nav class="tabs">
    <a class="tab ${tab === "videos" ? "active" : ""}" href="#/a/${esc(acc.id)}">Videos</a>
    <a class="tab ${tab === "settings" ? "active" : ""}" href="#/a/${esc(acc.id)}/settings">Settings</a>
    <a class="tab ${tab === "runs" ? "active" : ""}" href="#/a/${esc(acc.id)}/runs">Runs</a>
  </nav>`;
}

// "Make now" opens a small form: what to explain, extra instructions, length, how many, audience.
function makerDialog(acc) {
  document.getElementById("maker")?.remove();
  const explainer = acc.style === "explainer";
  const dlg = document.createElement("dialog");
  dlg.id = "maker";
  dlg.className = "maker";
  dlg.setAttribute("aria-label", "Make a video");
  dlg.innerHTML = `
    <form method="dialog" class="maker-in">
      <h2>Make a video for ${esc(acc.name)}</h2>
      <p class="muted small">${explainer ? "Animated explainer: plain-language narration with charts, icons and examples." : "Stock-footage video with captions."}</p>
      <label class="field wide"><span>What should the video explain?</span>
        <input id="mk-topic" maxlength="200" placeholder="e.g. What is a share" autocomplete="off">
        <small class="muted">Leave empty to let it pick a trending or evergreen topic by itself.</small></label>
      <label class="field wide"><span>Extra instructions (optional)</span>
        <textarea id="mk-prompt" rows="3" maxlength="1000" placeholder="e.g. Explain for complete beginners. Use a cricket team as the example. Mention the risk of losing money."></textarea></label>
      <div class="maker-row">
        ${explainer ? `<label class="field"><span>Length</span><select id="mk-length">${LENGTHS_OPTS.map(([v, l]) => `<option value="${v}" ${v === acc.length ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
        <label class="field"><span>How many</span><select id="mk-count">${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}">${n} video${n > 1 ? "s" : ""}</option>`).join("")}</select></label>
        ${acc.audiences?.length > 1 ? `<label class="field"><span>Audience</span><select id="mk-audience"><option value="">Keep the mix (${acc.audiences.map((a) => `${esc(a.label)} ${a.share}%`).join(" / ")})</option>${acc.audiences.map((a) => `<option value="${esc(a.id)}">Only ${esc(a.label)}</option>`).join("")}</select></label>` : ""}
      </div>
      ${acc.youtube_auto ? `<label class="check"><input type="checkbox" id="mk-upload"> Also upload to YouTube as a private draft</label>` : ""}
      <p class="muted small" id="mk-note"></p>
      <div class="maker-foot">
        <button class="btn" value="cancel" id="mk-cancel">Cancel</button>
        <button class="btn primary" id="mk-go" value="go">▶ Start</button>
      </div>
    </form>`;
  document.body.append(dlg);
  const note = () => {
    const n = +dlg.querySelector("#mk-count").value, aud = dlg.querySelector("#mk-audience");
    const topic = dlg.querySelector("#mk-topic").value.trim();
    dlg.querySelector("#mk-note").textContent = topic && n > 1 && aud && !aud.value
      ? `You'll get ${n} versions of this topic, split across the audience mix (for example one with Indian examples and one with global examples).`
      : "";
  };
  dlg.addEventListener("input", note);
  dlg.querySelector("#mk-cancel").addEventListener("click", (e) => { e.preventDefault(); dlg.close(); });
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("#mk-go").addEventListener("click", async (e) => {
    e.preventDefault();
    const go = dlg.querySelector("#mk-go");
    const count = +dlg.querySelector("#mk-count").value;
    const audSel = dlg.querySelector("#mk-audience");
    const topic = dlg.querySelector("#mk-topic").value.trim();
    go.disabled = true; go.textContent = "Starting…";
    try {
      const r = await Studio.generate(acc.id, {
        count, upload: !!dlg.querySelector("#mk-upload")?.checked, audience: audSel?.value || "",
        topic, prompt: dlg.querySelector("#mk-prompt").value, length: dlg.querySelector("#mk-length")?.value || "",
      });
      if (!r.ok) throw new Error(r.errors.join("; "));
      PENDING[acc.id] = { since: Date.now(), count, topic,
        audienceLabel: audSel?.value ? audSel.selectedOptions[0].textContent.replace(/^Only /, "") : null };
      dlg.close();
      updateActivityUI();
      toast(`Started in the cloud${topic ? `: "${topic}"` : ""}. Progress shows on the Videos tab; it takes about 5-10 minutes.`);
      setTimeout(() => refreshActivity(true), 6000);
    } catch (err) {
      toast(err.message, true);
      go.disabled = false; go.textContent = "▶ Start";
    }
  });
  dlg.showModal();
  dlg.querySelector("#mk-topic").focus();
}

function wireGenerate(acc) {
  $("#gen").addEventListener("click", () => makerDialog(acc));
}

// ---------------------------------------------------------------- live progress (videos being made)
const PHASE_LABELS = {
  queued: "Waiting for a cloud machine…",
  setup: "Setting up the cloud machine…",
  making: "Making videos…",
  saving: "Saving to your library…",
};

function progressRow(v) {
  const failed = v.status === "failed";
  const finished = v.status === "done";
  const pct = finished ? 99 : (Number.isFinite(v.percent) ? Math.max(0, Math.min(100, v.percent)) : null);
  const label = failed ? `Failed${v.error ? ": " + v.error : ""}` : finished ? "Finished, saving to your library…" : (v.stage_label || "Working…");
  const name = v.title || (v.total > 1 ? `New video ${v.index} of ${v.total}` : "New video");
  return `<div class="vcard creating ${failed ? "failed" : ""}">
    <div class="vtop">
      <div><div class="vtitle">${esc(name)}</div>
        <div class="vmeta"><span class="badge ${failed ? "b-bad" : "b-info"}">${failed ? "Failed" : "Creating…"}</span>
          ${v.audience_label ? `<span class="badge b-aud">For ${esc(v.audience_label)}</span>` : ""} ${esc(label)}</div></div>
      <div class="pct">${pct === null ? "" : `${pct}%`}</div>
    </div>
    <div class="pbar ${pct === null ? "indeterminate" : ""}" role="progressbar" aria-label="${esc(name)}" ${pct === null ? "" : `aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"`}><span style="width:${pct === null ? 30 : pct}%"></span></div>
  </div>`;
}

function activityBlock(id) {
  const a = ACTIVITY[id];
  const p = PENDING[id];
  if (!a && !p) return "";
  let rows;
  if (!a) {
    rows = Array.from({ length: p.count || 1 }, (_, k) =>
      progressRow({ index: k + 1, total: p.count, title: p.topic || null, stage_label: "Starting the run…", audience_label: p.audienceLabel }));
  } else if (!a.videos.length) {
    rows = [progressRow({ title: a.phase === "saving" ? "Your new videos" : null, stage_label: PHASE_LABELS[a.phase], percent: a.phase === "saving" ? 98 : null })];
  } else {
    rows = a.videos.map((v) => progressRow({ ...v, total: a.videos.length }));
  }
  const since = a?.run?.started || (p && new Date(p.since).toISOString());
  return `<div class="card activity">
    <div class="activity-head"><b>Being made now</b>
      <span class="muted small">${since ? `started ${esc(ago(since))}` : ""}${a?.run?.url ? ` · <a href="${esc(a.run.url)}" target="_blank" rel="noopener">Run log</a>` : ""}</span></div>
    ${rows.join("")}
  </div>`;
}

function miniActivity(id) {
  const a = ACTIVITY[id];
  const p = PENDING[id];
  if (!a && !p) return "";
  const vids = a?.videos || [];
  const pct = vids.length
    ? Math.round(vids.reduce((t, v) => t + (v.status === "working" ? (v.percent || 0) : 99), 0) / vids.length)
    : (a?.phase === "saving" ? 98 : null);
  const label = !a ? "Starting…" : a.phase === "making" && vids.length
    ? `Creating ${vids.length} video${vids.length > 1 ? "s" : ""}` : PHASE_LABELS[a.phase].replace("…", "");
  return `<div class="mini-act"><div><span class="badge b-info">${esc(label)}</span>${pct === null ? "" : ` <b>${pct}%</b>`}</div>
    <div class="pbar ${pct === null ? "indeterminate" : ""}"><span style="width:${pct === null ? 30 : pct}%"></span></div></div>`;
}

const emptyText = (id) => (ACTIVITY[id] || PENDING[id])
  ? "Your first videos are being made (see above). They'll appear here when they're ready."
  : "No videos yet. Click ▶ Make now, or wait for the daily run.";

function updateActivityUI() {
  if (ROUTE[0] === "a" && ROUTE[1] && (ROUTE[2] || "videos") === "videos") {
    const box = $("#activity");
    if (box) box.innerHTML = activityBlock(ROUTE[1]);
    const none = $("#vnone");
    if (none) none.textContent = emptyText(ROUTE[1]);
  } else if (!ROUTE.length) {
    $$("[data-act]").forEach((el) => { el.innerHTML = miniActivity(el.dataset.act); });
  }
}

let ACT_BUSY = false;
let ACT_TICK = 0;
async function refreshActivity(force = false) {
  if (ACT_BUSY || !Studio.connected() || !STATE) return;
  ACT_BUSY = true;
  try {
    const next = await Studio.activity();
    const finished = Object.keys(ACTIVITY).filter((id) => !next[id]);
    ACTIVITY = next;
    for (const id of Object.keys(PENDING)) {
      if (next[id] || Date.now() - PENDING[id].since > 180000) delete PENDING[id];
    }
    if (finished.length) {
      // a run just finished: its new videos are now in history, releases and previews
      Studio.invalidate("releases", "preview-branches", ...finished.flatMap((id) => [`history:${id}`, `posted:${id}`, `previews:${id}`, `deleted:${id}`]));
      const names = finished.map((id) => account(id)?.name || id).join(", ");
      toast(`New videos are ready: ${names}`);
      await loadState();
      const onIt = !ROUTE.length || (ROUTE[0] === "a" && finished.includes(ROUTE[1]) && (ROUTE[2] || "videos") !== "settings");
      if (onIt) { route(true); return; }
    }
    updateActivityUI();
  } catch (e) {
    if (force) toast(e.message, true);
  } finally {
    ACT_BUSY = false;
  }
}

// every 8 s while something is being made, every 40 s otherwise (to notice the daily run)
setInterval(() => {
  if (document.visibilityState !== "visible") return;
  ACT_TICK++;
  const busy = Object.keys(ACTIVITY).length || Object.keys(PENDING).length;
  if (busy || ACT_TICK % 5 === 0) refreshActivity();
}, 8000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshActivity(); });

// ---------------------------------------------------------------- overview
function viewOverview() {
  const s = STATE;
  const cards = s.accounts.map((a) => `
    <div class="card acct">
      <div class="acct-head">
        <div style="flex:1;min-width:0">
          <a class="acct-name" href="#/a/${esc(a.id)}">${esc(a.name)}</a>
          <div class="acct-niche">${esc(a.niche || "")} · ${esc(a.language || "")}</div>
        </div>
        <span class="badge ${a.enabled ? "b-ok" : "b-neutral"}">${a.enabled ? "On" : "Off"}</span>
      </div>
      ${a.problems.length ? `<div class="banner bad small" style="margin:0">Settings need fixing</div>` : ""}
      <div class="stats">
        <div class="stat"><b>${a.stats.ready}</b><span>Ready to post</span></div>
        <div class="stat"><b>${a.stats.this_week}</b><span>This week</span></div>
        <div class="stat"><b>${a.stats.failed}</b><span>Failed</span></div>
      </div>
      <div class="small muted">Last run: ${jobBadge(a.last_job)} ${a.last_job ? esc(ago(a.last_job.started)) : ""}
        ${a.youtube_auto ? ' · <span class="badge b-info">YouTube auto-upload</span>' : ""}</div>
      <div data-act="${esc(a.id)}">${miniActivity(a.id)}</div>
      <div class="acct-actions">
        <a class="btn primary small" href="#/a/${esc(a.id)}">Videos</a>
        <a class="btn small" href="#/a/${esc(a.id)}/settings">Settings</a>
        <a class="btn small" href="#/a/${esc(a.id)}/runs">Runs</a>
      </div>
    </div>`).join("");

  view().innerHTML = `
    ${banners(s.errors)}
    <div class="page-head">
      <h1>Your accounts</h1><span class="spacer"></span>
      <span class="muted small">Next daily run: ${esc(fmtDate(s.next_run))} (accounts that are On)</span>
    </div>
    <div class="grid">${cards}<a class="card new-card" href="#/new">+ New account</a></div>
    <section class="block">
      <h2>Recent runs</h2>
      ${runsList(s.runs, null)}
    </section>`;
}

function runsList(runs, accountId) {
  const rows = runs.map((r) => {
    const jobs = accountId ? r.jobs.filter((j) => j.account === accountId) : r.jobs;
    if (accountId && !jobs.length) return "";
    const nameOf = (id) => account(id)?.name || id;
    const took = (j) => j.completed && j.started ? Math.max(1, Math.round((new Date(j.completed) - new Date(j.started)) / 60000)) + " min" : "";
    const result = r.status !== "completed" ? '<span class="badge b-info">Running</span>'
      : r.conclusion === "success" ? '<span class="badge b-ok">Succeeded</span>'
      : r.conclusion === "cancelled" ? '<span class="badge b-neutral">Cancelled</span>'
      : '<span class="badge b-bad">Problems</span>';
    return `<div class="lrow">
      <div><a href="${esc(r.url)}" target="_blank" rel="noopener">#${esc(r.number)}</a></div>
      <div class="small">${esc(fmtDate(r.started))}<div class="muted">${r.event === "schedule" ? "Daily schedule" : r.event === "workflow_dispatch" ? "Started by you" : esc(r.event)}</div></div>
      <div>${result}</div>
      <div class="jobs">${jobs.map((j) => `<a href="${esc(j.url)}" target="_blank" rel="noopener" title="${esc(took(j))}">${jobBadge(j).replace(/>([^<]+)</, (m, label) => `>${esc(nameOf(j.account))}: ${label}<`)}</a>`).join("") || '<span class="muted small">no account jobs</span>'}</div>
    </div>`;
  }).join("");
  return rows ? `<div class="card list runs">${rows}</div>` : `<div class="card empty">No runs yet.</div>`;
}

// ---------------------------------------------------------------- best posting time
function tzParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return o;
}
function nextBest(times, tz) {
  if (!times || !tz) return null;
  const now = new Date();
  try {
    for (let d = 0; d < 8; d++) {
      const probe = new Date(now.getTime() + d * 86400000);
      const o = tzParts(probe, tz);
      const offset = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute) - Math.floor(probe.getTime() / 60000) * 60000;
      const list = ((o.weekday === "Sat" || o.weekday === "Sun") ? times.weekend : times.weekday) || [];
      for (const hm of [...list].sort()) {
        const [hh, mm] = hm.split(":").map(Number);
        const when = new Date(Date.UTC(+o.year, +o.month - 1, +o.day, hh, mm) - offset);
        if (when > now) return { when, hm };
      }
    }
  } catch (e) { return null; }
  return null;
}
// Posting times for one video: its audience's times (e.g. India prime time), else the account's.
function timesFor(cfg, v) {
  const prof = (cfg?.audiences || []).find((a) => a.id === v?.audience);
  const base = cfg?.posting_times || {};
  const out = { timezone: prof?.timezone || base.timezone };
  for (const [p] of PLATFORMS) out[p] = prof?.posting_times?.[p] || base[p];
  return out;
}
const bestLabel = (cfg, platform, v) => {
  const pt = timesFor(cfg, v);
  const b = nextBest(pt[platform], pt.timezone);
  if (!b) return "";
  return `Best next time: <b>${esc(b.when.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }))}</b> your time (${esc(b.hm)} ${esc(String(pt.timezone).split("/").pop().replace("_", " "))})`;
};

// ---------------------------------------------------------------- videos
const OPEN = new Set();
let VFILTER = "all", VQUERY = "", VAUD = "";

async function viewVideos(id) {
  const acc = account(id);
  view().innerHTML = accountHead(acc, "videos") + `<p class="muted">Loading videos…</p>`;
  wireGenerate(acc);
  const [videos, detail] = await Promise.all([Studio.videos(id), Studio.account(id)]);
  const cfg = detail.merged;

  const isPosted = (v) => PLATFORMS.every(([p]) => v.posted?.[p]);
  const statusBadge = (v) => {
    if (v.status === "uploaded") return '<span class="badge b-info">On YouTube (private draft)</span>';
    if (v.status === "rendered") return '<span class="badge b-ok">Ready to post</span>';
    if (v.status === "failed") return '<span class="badge b-bad">Failed</span>';
    return `<span class="badge b-warn">${esc(v.status)}</span>`;
  };
  const matches = (v) => {
    if (VFILTER === "ready" && (v.status === "failed" || isPosted(v))) return false;
    if (VFILTER === "posted" && !isPosted(v)) return false;
    if (VFILTER === "failed" && v.status !== "failed") return false;
    if (VAUD && v.audience !== VAUD) return false;
    if (VQUERY && !((v.title || "") + " " + (v.topic || "")).toLowerCase().includes(VQUERY)) return false;
    return true;
  };
  const audLabels = new Map((cfg.audiences || []).map((a) => [a.id, a.label]));
  const copyField = (i, label, key, text) => `
    <div class="field-copy"><label>${esc(label)} <button class="btn small" data-copy="${i}|${key}">Copy</button></label><pre>${esc(text)}</pre></div>`;

  const postPanel = (v, i) => {
    const pt = v.platform_text;
    if (!pt) return `<div class="postit"><div class="pbox muted small">Ready-to-paste text isn't available for this older video.</div></div>`;
    const box = (p, title, inner) => `
      <div class="pbox">
        <h3>${title}<span class="spacer"></span>
          <label class="check"><input type="checkbox" data-posted="${i}|${p}" ${v.posted?.[p] ? "checked" : ""}> Posted</label></h3>
        ${inner}
        <div class="besttime">${bestLabel(cfg, p, v)}</div>
      </div>`;
    const studio = v.youtube_id ? `<div class="small"><a href="https://studio.youtube.com/video/${encodeURIComponent(v.youtube_id)}/edit" target="_blank" rel="noopener">Open in YouTube Studio</a> (already uploaded as a private draft)</div>` : "";
    return `<div class="postit">
      ${box("youtube", "YouTube Shorts", studio + copyField(i, "Title", "youtube.title", pt.youtube.title) + copyField(i, "Description", "youtube.description", pt.youtube.description) + copyField(i, "Tags", "youtube.tags", (pt.youtube.tags || []).join(", ")))}
      ${box("instagram", "Instagram Reels", copyField(i, "Caption", "instagram.caption", pt.instagram.caption))}
      ${box("facebook", "Facebook Reels", copyField(i, "Caption", "facebook.caption", pt.facebook.caption))}
    </div>`;
  };

  function render() {
    const rows = videos.map((v, i) => [v, i]).filter(([v]) => matches(v));
    const list = rows.map(([v, i]) => {
      const meta = [v.topic && v.topic !== v.title ? v.topic : "", fmtDate(v.created), v.fact_check_fixes ? `fact-check fixed ${v.fact_check_fixes}` : ""].filter(Boolean).join(" · ");
      const dots = PLATFORMS.map(([p, , short]) => `<span class="dot ${v.posted?.[p] ? "on" : ""}" title="${v.posted?.[p] ? "Posted " + esc(fmtDate(v.posted[p])) : "Not posted yet"}">${short}</span>`).join("");
      const canPost = v.status !== "failed";
      const download = v.download
        ? `<a class="btn small primary" href="${esc(v.download.url)}" target="_blank" rel="noopener" title="Downloads from your private GitHub repository (be signed in to github.com)">⬇ Download${v.download.size ? ` <span style="opacity:.8">${esc(fmtSize(v.download.size))}</span>` : ""}</a>`
        : v.status === "failed" ? `<span class="muted small">No video file</span>` : `<span class="muted small">File is only on the PC that made it</span>`;
      const cover = v.cover ? `<a class="btn small" href="${esc(v.cover)}" target="_blank" rel="noopener" title="Reel cover image: upload it as the Instagram cover">⬇ Cover</a>` : "";
      const yt = v.youtube_id ? `<a class="btn small" href="https://studio.youtube.com/video/${encodeURIComponent(v.youtube_id)}/edit" target="_blank" rel="noopener">YouTube Studio</a>` : "";
      return `<div class="vcard">
        <div class="vtop">
          <div><div class="vtitle">${esc(v.title || v.topic || v.asset || "Untitled")}</div>
            <div class="vmeta">${statusBadge(v)} ${v.audience ? `<span class="badge b-aud">For ${esc(audLabels.get(v.audience) || v.audience_label || v.audience)}</span>` : ""} ${esc(meta)}</div>
            ${v.error ? `<div class="verr">${esc(v.error)}</div>` : ""}</div>
          <div class="vactions">
            ${canPost ? `<span class="posted-dots" aria-label="Posted to">${dots}</span>` : ""}
            ${v.preview ? `<button class="btn small" data-watch="${i}">▶ Watch</button>` : ""}
            ${download}${cover}${yt}
            ${canPost ? `<button class="btn small" data-toggle="${i}">${OPEN.has(v.asset) ? "Hide text" : "Post it"}</button>` : ""}
            <button class="btn small danger" data-delete="${i}" title="Delete this video permanently">Delete</button>
          </div>
        </div>
        ${canPost && OPEN.has(v.asset) ? postPanel(v, i) : ""}
      </div>`;
    }).join("");

    const chips = [["all", "All"], ["ready", "Ready to post"], ["posted", "Posted everywhere"], ["failed", "Failed"]]
      .map(([k, l]) => `<button class="chip" data-filter="${k}" aria-pressed="${VFILTER === k}">${l}</button>`).join("");
    view().innerHTML = accountHead(acc, "videos") + `
      <div class="row-flex" style="margin-bottom:12px">
        <div class="chips">${chips}</div><span class="spacer"></span>
        ${audLabels.size > 1 ? `<select id="vaud" aria-label="Filter by audience" style="width:auto"><option value="">All audiences</option>${[...audLabels].map(([aid, label]) => `<option value="${esc(aid)}" ${VAUD === aid ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>` : ""}
        <input type="search" id="vsearch" placeholder="Search title or topic" value="${esc(VQUERY)}" style="max-width:240px">
        <button class="btn small" id="vrefresh">↻ Refresh</button>
      </div>
      <div id="activity">${activityBlock(id)}</div>
      <div class="card">${list || (videos.length ? `<div class="empty">No videos match.</div>` : `<div class="empty" id="vnone">${emptyText(id)}</div>`)}</div>
      <p class="muted small">Downloads come straight from your private GitHub repository, so be signed in to github.com in this browser.</p>`;
    wireGenerate(acc);

    $$("[data-filter]").forEach((b) => b.addEventListener("click", () => { VFILTER = b.dataset.filter; render(); }));
    $("#vaud")?.addEventListener("change", (e) => { VAUD = e.target.value; render(); });
    $("#vsearch").addEventListener("input", (e) => {
      VQUERY = e.target.value.trim().toLowerCase();
      const pos = e.target.selectionStart;
      render();
      const s = $("#vsearch"); s.focus(); s.setSelectionRange(pos, pos);
    });
    $("#vrefresh").addEventListener("click", async () => { Studio.invalidate(); await loadState(); viewVideos(id); });
    $$("[data-watch]").forEach((b) => b.addEventListener("click", () => watch(id, videos[+b.dataset.watch])));
    $$("[data-delete]").forEach((b) => b.addEventListener("click", async () => {
      const v = videos[+b.dataset.delete];
      const onYouTube = v.youtube_id
        ? "\n\nIt stays on YouTube: delete it in YouTube Studio too if you want it gone there."
        : "";
      if (!confirm(`Delete "${v.title || v.asset}"?\n\nThis permanently removes the video, its preview and its text from Shorts Studio. It can't be undone.${onYouTube}`)) return;
      b.disabled = true;
      b.textContent = "Deleting…";
      try {
        const r = await Studio.deleteVideo(id, v);
        if (!r.ok) throw new Error((r.errors || []).join("; "));
        const at = videos.indexOf(v);
        if (at >= 0) videos.splice(at, 1);
        OPEN.delete(v.asset);
        render();
        toast(r.warnings.length ? `Deleted (note: ${r.warnings.join("; ")})` : "Video deleted", r.warnings.length > 0);
        loadState().catch(() => { /* counts refresh on the next visit */ });
      } catch (e) {
        toast(e.message, true);
        b.disabled = false;
        b.textContent = "Delete";
      }
    }));
    $$("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
      const a = videos[+b.dataset.toggle].asset;
      OPEN.has(a) ? OPEN.delete(a) : OPEN.add(a);
      render();
    }));
    $$("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
      const [i, key] = b.dataset.copy.split("|");
      let text = getPath(videos[+i].platform_text, key);
      if (Array.isArray(text)) text = text.join(", ");
      try { await navigator.clipboard.writeText(text || ""); toast("Copied"); } catch (e) { toast("Couldn't copy: select the text and copy it by hand", true); }
    }));
    $$("[data-posted]").forEach((c) => c.addEventListener("change", async () => {
      const [i, p] = c.dataset.posted.split("|");
      const v = videos[+i];
      c.disabled = true;
      try {
        const r = await Studio.setPosted(id, v.asset, p, c.checked);
        if (!r.ok) throw new Error((r.errors || []).join("; "));
        v.posted = r.posted;
        render();
      } catch (e) { c.checked = !c.checked; c.disabled = false; toast(e.message, true); }
    }));
  }
  render();
}

// ---------------------------------------------------------------- watch (preview player)
let WATCHING = 0;
async function watch(accountId, v) {
  const dlg = $("#player");
  const vid = $("#player-video");
  const ticket = ++WATCHING; // ignore a slow load if another video was opened meanwhile
  $("#player-title").textContent = v.title || v.asset;
  $("#player-status").textContent = "Loading…";
  vid.removeAttribute("src");
  vid.load();
  if (!dlg.open) dlg.showModal();
  try {
    const url = await Studio.previewUrl(accountId, v.asset);
    if (ticket !== WATCHING || !dlg.open) return;
    vid.src = url;
    $("#player-status").textContent = "Preview quality. Use Download for the full-quality file.";
    vid.play().catch(() => { /* the user can press play */ });
  } catch (e) {
    if (ticket === WATCHING) $("#player-status").textContent = "Couldn't load this video: " + e.message;
  }
}

// ---------------------------------------------------------------- runs
function viewRuns(id) {
  const acc = account(id);
  view().innerHTML = accountHead(acc, "runs") + `
    <p class="muted small">Each run makes this account's videos in the cloud and stores them permanently. The daily run is at ${esc(fmtDate(STATE.next_run))} when the account is On. New videos appear under Videos when a run finishes.</p>
    ${runsList(STATE.runs, id)}
    <div class="row-flex" style="margin-top:12px"><button class="btn small" id="rrefresh">↻ Refresh</button></div>`;
  wireGenerate(acc);
  $("#rrefresh").addEventListener("click", async () => { await loadState(true); viewRuns(id); });
}

// ---------------------------------------------------------------- settings form
const LANGS = ["English", "Telugu", "Hindi", "Tamil", "Kannada", "Malayalam", "Marathi", "Bengali", "Gujarati", "Spanish", "Portuguese", "French", "German", "Arabic", "Indonesian"];
const LOCALES = ["en-US", "en-IN", "en-GB", "en-AU", "te-IN", "hi-IN", "ta-IN", "kn-IN", "ml-IN", "mr-IN", "bn-IN", "gu-IN", "es-ES", "es-MX", "pt-BR", "fr-FR", "de-DE", "ar-SA", "id-ID"];
const TIMEZONES = ["America/New_York", "America/Chicago", "America/Los_Angeles", "Europe/London", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Australia/Sydney"];
const FONTS = ["DejaVu Sans", "Noto Sans", "Noto Sans Telugu", "Noto Sans Devanagari", "Noto Sans Tamil", "Noto Sans Kannada", "Noto Sans Malayalam"];
const RATES = ["-20%", "-15%", "-10%", "-5%", "+0%", "+5%", "+10%", "+15%", "+20%"];

const LENGTHS_OPTS = [["short", "Short (~1 min)"], ["medium", "Medium (~1.5 min)"], ["long", "Long (~2.5 min)"]];
const SCHEMA = [
  { id: "basics", title: "Basics", note: "Who this account is for. The script writer uses all of this.", fields: [
    { path: "name", label: "Account name", type: "text" },
    { path: "enabled", label: "Make videos every day", type: "toggle", help: "Off = the daily run skips this account. You can still use ▶ Make now." },
    { path: "language", label: "Narration language", type: "text", list: LANGS },
    { path: "locale", label: "Locale", type: "text", list: LOCALES, help: "language-COUNTRY, e.g. te-IN. Sets news region and the voice list." },
    { path: "niche", label: "Niche", type: "textarea", wide: true, rows: 2 },
    { path: "audience", label: "Audience", type: "textarea", wide: true, rows: 2 },
    { path: "tone", label: "Tone", type: "text", wide: true },
    { path: "closing_line", label: "Closing line", type: "text", wide: true, help: "Spoken and captioned at the end of every video. {name} is replaced with the account name." },
    { path: "videos_per_run", label: "Videos per day", type: "number", min: 1, max: 6 },
  ] },
  { id: "audiences", title: "Audience mix", custom: true,
    note: "Every video is made for one of these audiences. Shares are balanced over time: 50/50 with 2 videos a day gives one of each; with 1 a day they alternate. Each audience has its own trends country, writing notes and posting times." },
  { id: "topics", title: "Topic sources", note: "Where topic ideas come from. Turn on the ones that fit the niche.", fields: [
    { path: "topics.sources.google_trends.enabled", label: "Google Trends", type: "toggle" },
    { path: "topics.sources.google_trends.geo", label: "Trends country code", type: "text", help: "US, IN, GB…" },
    { path: "topics.sources.google_news.enabled", label: "Google News search", type: "toggle" },
    { path: "topics.sources.google_news.queries", label: "News searches (one per line)", type: "list", rows: 4 },
    { path: "topics.sources.hackernews.enabled", label: "Hacker News front page (tech)", type: "toggle" },
    { path: "topics.sources.wikipedia_onthisday.enabled", label: "Wikipedia: on this day (history)", type: "toggle" },
    { path: "topics.sources.wikipedia_onthisday.lang", label: "Wikipedia language code", type: "text", help: "en, te, hi…" },
    { path: "topics.sources.rss.enabled", label: "Custom RSS feeds", type: "toggle" },
    { path: "topics.sources.rss.urls", label: "Feed URLs (one per line)", type: "list", rows: 3 },
    { path: "topics.topic_rules", label: "Topic rules", type: "textarea", wide: true, rows: 3, help: "What to prefer or avoid when picking topics." },
    { path: "topics.evergreen", label: "Evergreen topic ideas (one per line)", type: "list", wide: true, rows: 8 },
    { path: "topics.avoid_repeat_days", label: "Don't repeat a topic for (days)", type: "number", min: 0, max: 365 },
  ] },
  { id: "script", title: "Script & fact-check", note: "How scripts are written and checked before they're voiced.", fields: [
    { path: "script.min_words", label: "Minimum words", type: "number", min: 30, max: 400 },
    { path: "script.max_words", label: "Maximum words", type: "number", min: 30, max: 400, help: "About 2.5 English words per second." },
    { path: "script.hook_styles", label: "Opening hook styles (one per line, rotated)", type: "list", wide: true, rows: 5 },
    { path: "script.pick_best_hook", label: "Write 5 opening lines and keep the best", type: "toggle", help: "All 5 use this video's hook style, so videos still vary." },
    { path: "script.open_loop", label: "Add one early \"keep watching\" line", type: "toggle", help: "Promises a payoff later, e.g. \"the strangest part comes at the end\", and delivers it before the end." },
    { path: "script.extra_rules", label: "Extra writing rules", type: "textarea", wide: true, rows: 3 },
    { path: "script.banned_phrases", label: "Banned phrases (one per line)", type: "list", rows: 3 },
    { path: "script.fact_check.enabled", label: "Fact-check every script", type: "toggle" },
    { path: "script.fact_check.guidance", label: "What the fact-checker focuses on", type: "textarea", wide: true, rows: 3 },
    { path: "script.disclaimer", label: "Disclaimer (added to descriptions)", type: "textarea", wide: true, rows: 2 },
  ] },
  { id: "style", title: "Video style", note: "Animated explainers draw charts, icons, characters and diagrams in code and explain the topic step by step. Stock style uses stock footage with captions.", fields: [
    { path: "video.style", label: "Style", type: "select", options: [["explainer", "Animated explainer"], ["stock", "Stock footage + captions"]], wide: true },
    { path: "explainer.length", label: "Explainer length (default for Make now and daily runs)", type: "select", options: LENGTHS_OPTS },
    { path: "explainer.style", label: "Animation look", type: "select", options: [["editorial", "Editorial: bold colours, clean motion graphics"], ["paper", "Vintage paper: textures, hand-drawn characters"]] },
    { path: "explainer.quality", label: "Video quality", type: "select", options: [["4k60", "4K 60fps (upscaled from 1080p, recommended)"], ["1080p60", "1080p 60fps"], ["1080p30", "1080p 30fps (fastest)"], ["4k60-true", "4K 60fps, drawn at full 4K (very slow)"], ["4k30-true", "4K 30fps, drawn at full 4K"]], help: "4K takes about 3x longer to make than 1080p30 and uses more of GitHub's free minutes." },
    { path: "explainer.cover_motto", label: "Reel cover: small line", type: "text", help: "Shown in italics at the bottom of every reel cover, e.g. learn the game of zeros. Max 40 characters." },
    { path: "explainer.captions", label: "Captions", type: "select", options: [["words", "Spoken captions, word by word (recommended)"], ["keywords", "Keyword captions (one key word at a time)"], ["off", "No captions"]] },
    { path: "explainer.words_per_group", label: "Caption words on screen at once", type: "number", min: 1, max: 6 },
    { path: "explainer.sound_effects", label: "Soft whoosh/pop on scene changes", type: "toggle" },
    { path: "explainer.music_volume", label: "Music bed volume (0 = off)", type: "number", min: 0, max: 0.5, step: 0.01 },
  ] },
  { id: "voice", title: "Voice", note: "Pick who narrates. ElevenLabs needs your ELEVENLABS_API_KEY in the videos repository's secrets (its free plan doesn't allow monetized use). Own voice: upload a 15-30 second recording to assets/<account id>/voice/.", fields: [
    { path: "voice.engine", label: "Narrator", type: "select", options: [["edge", "AI voice (free)"], ["elevenlabs", "ElevenLabs voice"], ["clone", "My own voice (cloned with Chatterbox)"]], wide: true, help: "If ElevenLabs or your own voice fails in a run, that video uses the AI voice below." },
    { path: "voice.elevenlabs.voice_id", label: "ElevenLabs: voice ID", type: "text", help: "From elevenlabs.io: open the voice, click ⋯ then Copy voice ID." },
    { path: "voice.elevenlabs.model_id", label: "ElevenLabs: model", type: "select", options: [["eleven_multilingual_v2", "Multilingual v2 (best quality)"], ["eleven_turbo_v2_5", "Turbo v2.5 (half the credits)"], ["eleven_flash_v2_5", "Flash v2.5 (half the credits, fastest)"], ["eleven_v3", "v3 (very expressive)"], ["eleven_v4", "v4 (most expressive, lively)"]] },
    { path: "voice.elevenlabs.stability", label: "ElevenLabs: stability", type: "number", min: 0, max: 1, step: 0.05, help: "Lower = more expressive, higher = steadier." },
    { path: "voice.elevenlabs.similarity_boost", label: "ElevenLabs: similarity", type: "number", min: 0, max: 1, step: 0.05 },
    { path: "voice.elevenlabs.style", label: "ElevenLabs: style", type: "number", min: 0, max: 1, step: 0.05, help: "0 is most natural." },
    { path: "voice.elevenlabs.speed", label: "ElevenLabs: speed", type: "number", min: 0.7, max: 1.2, step: 0.05, help: "Multilingual v2, Turbo and Flash only (v3 and v4 ignore it: use Tempo)." },
    { path: "voice.elevenlabs.tempo", label: "ElevenLabs: tempo", type: "number", min: 0.8, max: 1.3, step: 0.05, help: "Speeds the finished voice up or down without changing its pitch. 1.15 = lively pace." },
    { path: "voice.elevenlabs.emotion_tags", label: "ElevenLabs: lively delivery cues (v3 and v4)", type: "toggle", help: "Adds curious / excited / confident cues so the narrator doesn't sound flat." },
    { path: "voice.clone.model", label: "Own voice: model", type: "select", options: [["chatterbox", "Chatterbox (best quality)"], ["chatterbox-turbo", "Chatterbox Turbo (faster)"]] },
    { path: "voice.clone.exaggeration", label: "Own voice: expressiveness", type: "number", min: 0.25, max: 1.5, step: 0.05, help: "0.5 natural. Higher = more energetic." },
    { path: "voice.clone.cfg_weight", label: "Own voice: pacing", type: "number", min: 0, max: 1, step: 0.05, help: "0.5 natural. Lower = slower, more deliberate." },
    { path: "voice.clone.sample", label: "Own voice: recording file (optional)", type: "text", help: "Blank = the first audio file in assets/<account id>/voice/." },
    { path: "voice.name", label: "AI voice", type: "voice", wide: true },
    { path: "voice.rate", label: "Speaking speed", type: "select", options: RATES, help: "+0% is natural. Lower = slower." },
    { path: "voice.fallbacks", label: "Backup voices (one per line)", type: "list", rows: 2, help: "Used only if the main voice fails." },
  ] },
  { id: "look", title: "Captions & footage", note: "How the burned-in captions look and what footage fills gaps.", fields: [
    { path: "video.caption.font", label: "Caption font", type: "text", list: FONTS, help: "Telugu/Hindi need the matching Noto font." },
    { path: "video.caption.size", label: "Caption size", type: "number", min: 40, max: 160 },
    { path: "video.caption.words_per_group", label: "Words on screen at once", type: "number", min: 1, max: 6 },
    { path: "video.caption.margin_v", label: "Distance from bottom (px)", type: "number", min: 0, max: 1500 },
    { path: "video.caption.color", label: "Text color", type: "color" },
    { path: "video.caption.highlight", label: "Spoken-word highlight", type: "color" },
    { path: "video.caption.outline", label: "Outline thickness", type: "number", min: 0, max: 20 },
    { path: "video.caption.uppercase", label: "UPPERCASE captions (Latin scripts)", type: "toggle" },
    { path: "video.hook_text.enabled", label: "Text hook at the top for the first seconds", type: "toggle", wide: true, help: "A short bold line for people watching with the sound off. Uses the caption font and color." },
    { path: "video.hook_text.seconds", label: "Text hook: seconds on screen", type: "number", min: 1, max: 6, step: 0.5 },
    { path: "video.hook_text.size", label: "Text hook size", type: "number", min: 40, max: 200 },
    { path: "video.hook_text.margin_v", label: "Text hook: distance from top (px)", type: "number", min: 0, max: 1500 },
    { path: "video.fallback_queries", label: "Fallback footage searches (one per line)", type: "list", rows: 3 },
    { path: "video.music_volume", label: "Background music volume (0-1)", type: "number", min: 0, max: 1, step: 0.01, help: "Music files go in assets/<account id>/music/ in the videos repository." },
  ] },
  { id: "times", title: "Posting times", note: "Best times to post, in the audience's timezone (24-hour, comma-separated). Shown next to each video.", fields: [
    { path: "posting_times.timezone", label: "Audience timezone", type: "text", list: TIMEZONES, wide: true },
    { path: "posting_times.youtube.weekday", label: "YouTube: weekdays", type: "times" },
    { path: "posting_times.youtube.weekend", label: "YouTube: weekends", type: "times" },
    { path: "posting_times.instagram.weekday", label: "Instagram: weekdays", type: "times" },
    { path: "posting_times.instagram.weekend", label: "Instagram: weekends", type: "times" },
    { path: "posting_times.facebook.weekday", label: "Facebook: weekdays", type: "times" },
    { path: "posting_times.facebook.weekend", label: "Facebook: weekends", type: "times" },
  ] },
  { id: "text", title: "Titles & captions", note: "Extra text added to the ready-to-paste YouTube, Instagram and Facebook text.", fields: [
    { path: "platform_text.category_id", label: "YouTube category", type: "select", options: [["27", "Education"], ["28", "Science & Technology"], ["22", "People & Blogs"], ["24", "Entertainment"], ["25", "News & Politics"]] },
    { path: "platform_text.credit_line", label: "Credit line", type: "text" },
    { path: "platform_text.default_tags", label: "YouTube tags always added (one per line)", type: "list", rows: 4 },
    { path: "platform_text.extra_hashtags", label: "Hashtags always added (one per line)", type: "list", rows: 4 },
  ] },
  { id: "publish", title: "Publishing", note: "Right now you post by hand from the Videos tab. YouTube auto-upload needs this channel's own keys. Instagram and Facebook auto-posting are not built yet.", fields: [
    { path: "publish.youtube.enabled", label: "Auto-upload to YouTube as a private draft", type: "toggle" },
    { path: "publish.youtube.mode", label: "Upload mode", type: "select", options: [["private", "Private draft"], ["scheduled", "Scheduled (after API audit)"], ["public", "Public immediately"]] },
    { path: "publish.youtube.secrets_prefix", label: "Secrets prefix", type: "text", help: "Blank for Money Decimal. Others, e.g. HISTORY_ (keys HISTORY_YT_CLIENT_ID…)." },
    { path: "publish.youtube.made_for_kids", label: "Made for kids", type: "toggle" },
  ] },
];

const assToHex = (s) => /^&H[0-9A-Fa-f]{8}$/.test(s || "") ? "#" + s.slice(8, 10) + s.slice(6, 8) + s.slice(4, 6) : "#ffffff";
const hexToAss = (h) => "&H00" + (h.slice(5, 7) + h.slice(3, 5) + h.slice(1, 3)).toUpperCase();
const fid = (path) => "f-" + path.replace(/\./g, "-");
const speedOf = (rate) => { const n = parseInt(String(rate).replace("%", ""), 10); return Number.isFinite(n) ? Math.min(2, Math.max(0.5, 1 + n / 100)) : 1; };

function fieldHtml(f, cfg) {
  const v = getPath(cfg, f.path);
  const id = fid(f.path);
  const help = f.help ? `<div class="help">${esc(f.help)}</div>` : "";
  const dl = f.list ? `<datalist id="${id}-dl">${f.list.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>` : "";
  let input;
  switch (f.type) {
    case "toggle":
      return `<div class="field ${f.wide ? "wide" : ""}" data-path="${f.path}"><label class="toggle"><input type="checkbox" id="${id}" ${v ? "checked" : ""}> ${esc(f.label)}</label>${help}<div class="ferr"></div></div>`;
    case "textarea": input = `<textarea id="${id}" rows="${f.rows || 3}">${esc(v ?? "")}</textarea>`; break;
    case "list": input = `<textarea id="${id}" rows="${f.rows || 4}">${esc((v || []).join("\n"))}</textarea>`; break;
    case "times": input = `<input type="text" id="${id}" value="${esc((v || []).join(", "))}" placeholder="12:30, 19:00">`; break;
    case "number": input = `<input type="number" id="${id}" value="${esc(v ?? "")}" ${f.min != null ? `min="${f.min}"` : ""} ${f.max != null ? `max="${f.max}"` : ""} step="${f.step || 1}">`; break;
    case "color": input = `<input type="color" id="${id}" value="${assToHex(v)}">`; break;
    case "select": {
      const opts = f.options.map((o) => Array.isArray(o) ? o : [o, o]);
      if (v != null && !opts.some(([val]) => String(val) === String(v))) opts.unshift([v, v]);
      input = `<select id="${id}">${opts.map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? "selected" : ""}>${esc(lab)}</option>`).join("")}</select>`;
      break;
    }
    case "voice":
      input = `<div class="voice-row"><select id="${id}"><option value="${esc(v)}">${esc(v)}</option></select><button class="btn" type="button" id="hear">▶ Hear sample</button></div><audio id="sample" hidden preload="none"></audio>`;
      break;
    default: input = `<input type="text" id="${id}" value="${esc(v ?? "")}" ${f.list ? `list="${id}-dl"` : ""}>`;
  }
  return `<div class="field ${f.wide ? "wide" : ""}" data-path="${f.path}"><label for="${id}">${esc(f.label)}</label>${input}${dl}${help}<div class="ferr"></div></div>`;
}

function readField(f) {
  const el = document.getElementById(fid(f.path));
  switch (f.type) {
    case "toggle": return el.checked;
    case "number": return el.value === "" ? null : (f.step && f.step < 1 ? parseFloat(el.value) : parseInt(el.value, 10));
    case "list": return el.value.split("\n").map((x) => x.trim()).filter(Boolean);
    case "times": return el.value.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
    case "color": return hexToAss(el.value);
    case "text": return el.value.trim();
    default: return el.value;
  }
}

// ---------------------------------------------------------------- audience mix editor
const AUD_PLATFORMS = [["youtube", "YouTube"], ["instagram", "Instagram"], ["facebook", "Facebook"]];

function audienceCard(a, i) {
  const times = (p, d) => esc((a.posting_times?.[p]?.[d] || []).join(", "));
  const text = (k, label, extra = "") =>
    `<div class="field"><label>${esc(label)}</label><input type="text" data-a="${i}" data-k="${k}" value="${esc(a[k] ?? "")}" ${extra}></div>`;
  return `<div class="aud-card" data-card="${i}">
    <div class="aud-head">
      <div class="field"><label>Name</label><input type="text" data-a="${i}" data-k="label" value="${esc(a.label ?? "")}" maxlength="30"></div>
      <div class="field aud-share"><label>Share %</label><input type="number" min="0" max="100" data-a="${i}" data-k="share" value="${esc(a.share ?? 0)}"></div>
      <button class="btn small danger" type="button" data-aud-remove="${i}">Remove</button>
    </div>
    <div class="ferr aud-err"></div>
    <div class="fields">
      <div class="field wide"><label>Who these videos are for</label><textarea rows="2" data-a="${i}" data-k="target">${esc(a.target ?? "")}</textarea></div>
      <div class="field wide"><label>Writing notes</label><textarea rows="3" data-a="${i}" data-k="notes">${esc(a.notes ?? "")}</textarea>
        <div class="help">For example: money in rupees (₹, lakh, crore), Indian examples and places.</div></div>
      ${text("trends_geo", "Google Trends country", 'placeholder="IN" maxlength="2"')}
      ${text("news_locale", "News region", 'placeholder="en-IN" list="aud-locales"')}
      ${text("timezone", "Audience timezone", 'placeholder="Asia/Kolkata" list="aud-tz"')}
    </div>
    <details class="aud-more"><summary>Posting times &amp; extras</summary>
      <div class="fields">
        ${AUD_PLATFORMS.map(([p, label]) => `
          <div class="field"><label>${label}: weekdays</label><input type="text" data-a="${i}" data-k="posting_times.${p}.weekday" value="${times(p, "weekday")}" placeholder="12:30, 20:00"></div>
          <div class="field"><label>${label}: weekends</label><input type="text" data-a="${i}" data-k="posting_times.${p}.weekend" value="${times(p, "weekend")}" placeholder="11:00, 19:30"></div>`).join("")}
        <div class="field"><label>Extra topic ideas (one per line)</label><textarea rows="4" data-a="${i}" data-k="evergreen">${esc((a.evergreen || []).join("\n"))}</textarea></div>
        <div class="field"><label>Extra hashtags (one per line)</label><textarea rows="4" data-a="${i}" data-k="extra_hashtags">${esc((a.extra_hashtags || []).join("\n"))}</textarea></div>
      </div>
    </details>
  </div>`;
}

function audValue(k, raw) {
  if (k === "share") return raw === "" ? 0 : parseInt(raw, 10);
  if (k === "evergreen" || k === "extra_hashtags") return raw.split("\n").map((x) => x.trim()).filter(Boolean);
  if (k.startsWith("posting_times.")) return raw.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  if (k === "trends_geo") return raw.trim().toUpperCase();
  return raw.trim();
}

function cleanAudiences(list) {
  return (list || []).map((a) => {
    const c = structuredClone(a);
    for (const k of ["notes", "trends_geo", "news_locale", "timezone"]) if (!c[k]) delete c[k];
    const pt = c.posting_times || {};
    for (const p of Object.keys(pt)) {
      const weekday = pt[p]?.weekday || [];
      const weekend = pt[p]?.weekend || [];
      if (!weekday.length && !weekend.length) delete pt[p];
      else pt[p] = { weekday, weekend };
    }
    if (Object.keys(pt).length) c.posting_times = pt; else delete c.posting_times;
    return c;
  });
}

async function viewSettings(id) {
  const acc = account(id);
  view().innerHTML = accountHead(acc, "settings") + `<p class="muted">Loading settings…</p>`;
  wireGenerate(acc);
  const detail = await Studio.account(id);
  const cfg = detail.merged;

  view().innerHTML = accountHead(acc, "settings") + `
    <div id="form-errors"></div>
    <div class="form-layout">
      <nav class="form-nav">${SCHEMA.map((s) => `<a href="#/a/${esc(id)}/settings" data-jump="${s.id}">${esc(s.title)}</a>`).join("")}</nav>
      <div>
        ${SCHEMA.map((s) => s.custom
          ? `<section class="card fsection" id="sec-${s.id}"><h2>${esc(s.title)}</h2><p>${esc(s.note)}</p>
              <div id="aud-list"></div>
              <div class="row-flex"><button class="btn" type="button" id="aud-add">+ Add audience</button><span class="muted small" id="aud-total"></span></div>
              <datalist id="aud-locales">${LOCALES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
              <datalist id="aud-tz">${TIMEZONES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></section>`
          : `<section class="card fsection" id="sec-${s.id}"><h2>${esc(s.title)}</h2><p>${esc(s.note)}</p>
              <div class="fields">${s.fields.map((f) => fieldHtml(f, cfg)).join("")}</div></section>`).join("")}
        <section class="card fsection"><h2>Remove account</h2><p>Stops all videos for this account and moves its settings to accounts/_archived/ (videos already made stay downloadable on GitHub).</p>
          <button class="btn danger" id="archive">Remove ${esc(acc.name)}</button></section>
        <div class="savebar"><button class="btn primary" id="save">Save settings</button>
          <span class="muted small">Saved settings go to GitHub, so the next cloud run uses them.</span></div>
      </div>
    </div>`;
  wireGenerate(acc);

  $$("[data-jump]").forEach((a) => a.addEventListener("click", (ev) => {
    ev.preventDefault();
    document.getElementById("sec-" + a.dataset.jump).scrollIntoView({ behavior: "smooth" });
  }));

  // audience mix: edited in memory, written into the account on Save
  const AUDS = structuredClone(Array.isArray(cfg.audiences) ? cfg.audiences : []);
  const audList = $("#aud-list");
  const audTotal = () => {
    const sum = AUDS.reduce((t, a) => t + (Number.isInteger(a.share) ? a.share : 0), 0);
    $("#aud-total").textContent = AUDS.length
      ? `Total share: ${sum}%${sum !== 100 ? " (shares work as proportions, so they don't have to add up to 100)" : ""}`
      : "";
  };
  const renderAuds = () => {
    audList.innerHTML = AUDS.map(audienceCard).join("")
      || `<p class="muted small">No audiences: every video uses the account's own audience. Add one to start a mix.</p>`;
    audTotal();
  };
  audList.addEventListener("input", (e) => {
    const el = e.target;
    if (!el.dataset || !el.dataset.k) return;
    setPath(AUDS[+el.dataset.a], el.dataset.k, audValue(el.dataset.k, el.value));
    audTotal();
  });
  audList.addEventListener("click", (e) => {
    const b = e.target.closest("[data-aud-remove]");
    if (!b) return;
    const a = AUDS[+b.dataset.audRemove];
    if (!confirm(`Remove the "${a.label}" audience from the mix? (It's only saved when you press Save settings.)`)) return;
    AUDS.splice(+b.dataset.audRemove, 1);
    renderAuds();
  });
  $("#aud-add").addEventListener("click", () => {
    let n = AUDS.length + 1;
    while (AUDS.some((a) => a.id === `audience-${n}`)) n++;
    AUDS.push({ id: `audience-${n}`, label: "New audience", share: 0, target: "", notes: "", evergreen: [], extra_hashtags: [] });
    renderAuds();
    audList.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  renderAuds();

  async function loadVoices() {
    const sel = document.getElementById(fid("voice.name"));
    const current = sel.value;
    const locale = document.getElementById(fid("locale")).value.trim() || "en-US";
    try {
      const list = await Studio.voices(locale);
      const names = list.map((v) => v.name);
      sel.innerHTML = (names.includes(current) ? "" : `<option value="${esc(current)}">${esc(current)} (not in ${esc(locale)})</option>`) +
        list.map((v) => `<option value="${esc(v.name)}" ${v.name === current ? "selected" : ""}>${esc(v.name)} · ${esc(v.gender)}</option>`).join("");
    } catch (e) { toast("Couldn't load voices: " + e.message, true); }
  }
  loadVoices();
  document.getElementById(fid("locale")).addEventListener("change", loadVoices);
  $("#hear").addEventListener("click", async () => {
    const voice = document.getElementById(fid("voice.name")).value;
    const speed = speedOf(document.getElementById(fid("voice.rate")).value);
    const a = $("#sample");
    a.src = Studio.sampleUrl(voice);
    a.defaultPlaybackRate = speed;
    a.playbackRate = speed;
    a.preservesPitch = true;
    try { await a.play(); } catch (e) { toast("No sample available for this voice yet.", true); }
  });

  $("#save").addEventListener("click", async () => {
    const raw = structuredClone(detail.raw);
    SCHEMA.forEach((s) => (s.fields || []).forEach((f) => setPath(raw, f.path, readField(f))));
    // only write the mix into the account when it differs from what it inherits (keeps the file small)
    const mix = cleanAudiences(AUDS);
    if (detail.raw.audiences !== undefined || JSON.stringify(mix) !== JSON.stringify(cleanAudiences(cfg.audiences))) raw.audiences = mix;
    $$(".field").forEach((el) => { el.classList.remove("invalid"); const fe = $(".ferr", el); if (fe) fe.textContent = ""; });
    $$(".aud-card").forEach((el) => { el.classList.remove("invalid"); $(".aud-err", el).textContent = ""; });
    $("#form-errors").innerHTML = "";
    const btn = $("#save");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      const r = await Studio.saveAccount(id, raw);
      if (!r.ok) {
        const all = SCHEMA.flatMap((s) => (s.fields || []).map((f) => f.path)).sort((a, b) => b.length - a.length);
        (r.errors || []).forEach((err) => {
          const card = /^audiences\[(\d+)\]/.exec(err);
          if (card) {
            const el = $(`.aud-card[data-card="${card[1]}"]`);
            if (el) { el.classList.add("invalid"); const fe = $(".aud-err", el); fe.textContent = (fe.textContent ? fe.textContent + " · " : "") + err.replace(/^audiences\[\d+\]\./, ""); }
            return;
          }
          const path = all.find((p) => err.startsWith(p));
          const el = path && $(`.field[data-path="${path}"]`);
          if (el) { el.classList.add("invalid"); $(".ferr", el).textContent = err; }
        });
        $("#form-errors").innerHTML = `<div class="banner bad">Fix these and save again:<br>${(r.errors || []).map(esc).join("<br>")}</div>`;
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        toast("Saved. The next run uses these settings.");
        detail.raw = raw;
        await loadState(true);
      }
    } catch (e) { toast(e.message, true); }
    btn.disabled = false; btn.textContent = "Save settings";
  });

  $("#archive").addEventListener("click", async () => {
    if (!confirm(`Remove "${acc.name}"? It stops making videos. Its settings are kept in accounts/_archived/ and existing videos stay on GitHub.`)) return;
    try {
      await Studio.archiveAccount(id);
      toast(`${acc.name} removed`);
      await loadState(true);
      location.hash = "#/";
    } catch (e) { toast(e.message, true); }
  });
}

// ---------------------------------------------------------------- new account
function viewNew() {
  let chosen = { template: STATE.templates[0]?.key };
  const tpls = STATE.templates.map((t) => `
    <button class="tpl" type="button" data-tpl="${esc(t.key)}" aria-pressed="${t.key === chosen.template}">
      <b>${esc(t.label)}</b><span class="muted small">${esc(t.description)}</span></button>`).join("");
  view().innerHTML = `
    ${banners(STATE.errors)}
    <div class="page-head"><h1>New account</h1></div>
    <div class="card fsection">
      <h2>1. Start from</h2>
      <div class="tpl-grid">${tpls}</div>
      <div class="field" style="max-width:420px"><label for="clone">…or copy an existing account</label>
        <select id="clone"><option value="">Don't copy</option>${STATE.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select></div>
      <h2 style="margin-top:18px">2. Name it</h2>
      <div class="field" style="max-width:420px;margin-top:8px"><label for="newname">Account name</label>
        <input type="text" id="newname" placeholder="e.g. Past Pixels" maxlength="60">
        <div class="help">You can change everything afterwards in Settings. New accounts start Off.</div></div>
      <div class="row-flex" style="margin-top:16px"><button class="btn primary" id="create">Create account</button><a class="btn" href="#/">Cancel</a></div>
    </div>`;
  $$("[data-tpl]").forEach((b) => b.addEventListener("click", () => {
    chosen = { template: b.dataset.tpl };
    $("#clone").value = "";
    $$("[data-tpl]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  }));
  $("#clone").addEventListener("change", (e) => {
    if (e.target.value) { chosen = { clone_from: e.target.value }; $$("[data-tpl]").forEach((x) => x.setAttribute("aria-pressed", "false")); }
  });
  $("#create").addEventListener("click", async () => {
    const name = $("#newname").value.trim();
    if (!name) { toast("Give the account a name", true); $("#newname").focus(); return; }
    const btn = $("#create");
    btn.disabled = true; btn.textContent = "Creating…";
    try {
      const r = await Studio.createAccount({ name, ...chosen });
      if (!r.ok) throw new Error((r.errors || []).join("; "));
      toast(`${name} created. Review its settings, then switch it On.`);
      await loadState(true);
      location.hash = `#/a/${r.id}/settings`;
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = "Create account"; }
  });
}

// ---------------------------------------------------------------- global wiring
$("#switcher").addEventListener("change", (e) => { location.hash = e.target.value ? `#/a/${e.target.value}` : "#/"; });
$("#refresh").addEventListener("click", async () => {
  const btn = $("#refresh");
  btn.disabled = true;
  try { await loadState(true); route(true); toast("Up to date"); } catch (e) { handleError(e); }
  btn.disabled = false;
});
$("#signout").addEventListener("click", () => {
  if (!confirm("Sign out of Shorts Studio on this device? You'll need your token to connect again.")) return;
  Studio.signOut();
  STATE = null;
  ACTIVITY = {};
  for (const k of Object.keys(PENDING)) delete PENDING[k];
  location.hash = "#/";
  route();
});
$("#theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("shorts-studio-theme", root.dataset.theme); } catch (e) { /* ignore */ }
});
try { const t = localStorage.getItem("shorts-studio-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* ignore */ }

$("#player-close").addEventListener("click", () => $("#player").close());
$("#player").addEventListener("close", () => {
  WATCHING++;
  const v = $("#player-video");
  v.pause();
  v.removeAttribute("src");
  v.load();
});

window.addEventListener("hashchange", () => route());
setInterval(async () => { // keep the overview and runs fresh; never re-render a form mid-edit
  if (Studio.connected() && STATE && (ROUTE.length === 0 || ROUTE[2] === "runs")) { try { await loadState(); route(true); } catch (e) { /* next tick */ } }
}, 60000);

Studio.init();
route();
