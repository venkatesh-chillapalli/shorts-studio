"use strict";
/* Shorts Studio data layer. Everything the app reads or writes goes straight from this browser to the
   GitHub REST API (api.github.com) with your token. No other server is involved. */
window.Studio = (() => {
  const API = "https://api.github.com";
  const WORKFLOW = "daily-shorts.yml";
  const CRON_UTC = [4, 15]; // keep in sync with the workflow's schedule
  const PLATFORMS = ["youtube", "instagram", "facebook"];
  const STORE_KEY = "shorts-studio-auth";
  const REPO_KEY = "shorts-studio-repo";
  const KEY_ORDER = ["id", "name", "enabled", "language", "locale", "niche", "audience", "tone", "closing_line",
    "videos_per_run", "topics", "script", "voice", "video", "posting_times", "platform_text", "publish"];
  const HEADER = "# Managed by the Shorts Studio app. You can also edit it by hand.\n";
  const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const RATE_RE = /^[+-]\d{1,2}%$/;
  const COLOR_RE = /^&H[0-9A-Fa-f]{8}$/;
  const LOCALE_RE = /^[a-z]{2,3}-[A-Z]{2}$/;
  const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

  let auth = null; // { repo, token }
  const cache = new Map();

  class GitHubError extends Error {
    constructor(status, message, raw) { super(message); this.status = status; this.raw = raw || ""; }
  }

  // ------------------------------------------------------------------ connection
  function storedAuth() {
    for (const store of [sessionStorage, localStorage]) {
      try {
        const v = JSON.parse(store.getItem(STORE_KEY) || "null");
        if (v && v.repo && v.token) return v;
      } catch (e) { /* storage blocked */ }
    }
    return null;
  }
  function forget() {
    for (const store of [sessionStorage, localStorage]) { try { store.removeItem(STORE_KEY); } catch (e) { /* ignore */ } }
  }
  function init() { auth = storedAuth(); return !!auth; }
  function lastRepo() { try { return localStorage.getItem(REPO_KEY) || ""; } catch (e) { return ""; } }

  async function connect(repo, token, remember) {
    repo = String(repo || "").trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
    token = String(token || "").trim();
    if (!REPO_RE.test(repo)) throw new GitHubError(0, "The repository should look like owner/name, for example your-name/finance-shorts.");
    if (!token) throw new GitHubError(0, "Paste your GitHub token first.");
    const previous = auth;
    auth = { repo, token };
    cache.clear();
    try {
      const info = await request(`${API}/repos/${repo}`);
      const { text } = await readFile("defaults.yaml");
      if (!text) throw new GitHubError(0, `${repo} doesn't look like a Shorts Studio repository (no defaults.yaml).`);
      if (info.private === false) console.warn("Heads up: this repository is public.");
    } catch (e) { auth = previous; cache.clear(); throw e; }
    forget();
    try {
      (remember ? localStorage : sessionStorage).setItem(STORE_KEY, JSON.stringify(auth));
      localStorage.setItem(REPO_KEY, repo);
    } catch (e) { /* private mode: stays connected for this tab only */ }
    return true;
  }
  function signOut() { forget(); auth = null; cache.clear(); }

  // ------------------------------------------------------------------ HTTP
  function explain(status, raw) {
    if (status === 401) return "GitHub didn't accept your token (it may be wrong or expired). Sign out and connect with a new token.";
    if (status === 403 && /rate limit/i.test(raw)) return "GitHub's hourly request limit was reached. Wait a few minutes and try again.";
    if (status === 403) return `Your token isn't allowed to do this (${raw || "403"}). It needs Contents and Actions set to "Read and write" for this repository.`;
    if (status === 404) return `GitHub says "not found"${raw ? ` (${raw})` : ""}. Check the repository name and that your token has access to it.`;
    if (status === 422) return `GitHub refused the change: ${raw}`;
    return `GitHub error ${status}${raw ? ": " + raw : ""}`;
  }

  async function request(url, { method = "GET", body, accept = "application/vnd.github+json", text = false, blob = false } = {}) {
    if (!auth) throw new GitHubError(401, "Not connected.");
    const headers = { Accept: accept, Authorization: `Bearer ${auth.token}`, "X-GitHub-Api-Version": "2022-11-28" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let r;
    try {
      r = await fetch(url, { method, headers, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new GitHubError(0, "Couldn't reach GitHub. Check your internet connection and try again.");
    }
    if (r.status === 204) return null;
    if (!r.ok) {
      let raw = "";
      try { raw = (await r.json()).message || ""; } catch (e) { /* not JSON */ }
      throw new GitHubError(r.status, explain(r.status, raw), raw);
    }
    return text ? r.text() : blob ? r.blob() : r.json();
  }

  const repoApi = (p) => `${API}/repos/${auth.repo}${p}`;
  const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");

  function b64decode(b64) {
    const bin = atob(String(b64).replace(/\s/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function b64encode(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  function cached(key, ttlSec, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ttlSec * 1000) return hit.v;
    const v = fn();
    cache.set(key, { t: Date.now(), v });
    v.catch(() => { if (cache.get(key)?.v === v) cache.delete(key); });
    return v;
  }
  function invalidate(...prefixes) {
    for (const k of [...cache.keys()]) if (!prefixes.length || prefixes.some((p) => k.startsWith(p))) cache.delete(k);
  }

  // ------------------------------------------------------------------ files (Contents API)
  async function readFile(path) {
    try {
      const d = await request(repoApi(`/contents/${encPath(path)}`));
      if (Array.isArray(d)) throw new GitHubError(0, `${path} is a folder, not a file`);
      if (d.encoding === "base64") return { text: b64decode(d.content), sha: d.sha };
      // files over 1 MB come without content in the JSON; fetch the raw bytes instead
      const raw = await request(repoApi(`/contents/${encPath(path)}`), { accept: "application/vnd.github.raw+json", text: true });
      return { text: raw, sha: d.sha };
    } catch (e) {
      if (e.status === 404) return { text: null, sha: null };
      throw e;
    }
  }
  async function listDir(path) {
    try {
      const d = await request(repoApi(`/contents/${encPath(path)}`));
      return Array.isArray(d) ? d : [];
    } catch (e) {
      if (e.status === 404) return [];
      throw e;
    }
  }
  // Commits use GitHub's private noreply address, so your real email never appears in the history.
  const identity = () => cached("me", 3600, async () => {
    const me = await request(`${API}/user`);
    return { name: me.login, email: `${me.id}+${me.login}@users.noreply.github.com` };
  });
  async function writeFile(path, text, message, sha) {
    const who = await identity();
    const body = { message, content: b64encode(text), committer: who, author: who };
    if (sha) body.sha = sha;
    try {
      return (await request(repoApi(`/contents/${encPath(path)}`), { method: "PUT", body })).content.sha;
    } catch (e) {
      if (e.status === 409 || (e.status === 422 && /sha/i.test(e.raw))) e.conflict = true;
      throw e;
    }
  }
  async function deleteFile(path, message, sha) {
    const who = await identity();
    await request(repoApi(`/contents/${encPath(path)}`), { method: "DELETE", body: { message, sha, committer: who, author: who } });
  }

  // ------------------------------------------------------------------ YAML + settings helpers
  const fromYaml = (text) => (text ? jsyaml.load(text) : null) || {};
  function toYaml(raw) {
    const ordered = {};
    for (const k of KEY_ORDER) if (k in raw) ordered[k] = raw[k];
    for (const k of Object.keys(raw)) if (!(k in ordered)) ordered[k] = raw[k];
    // Quote every string so Python's YAML reader can never reinterpret one (e.g. "12:30" as a number).
    return HEADER + jsyaml.dump(ordered, { lineWidth: -1, noRefs: true, forceQuotes: true, quotingType: '"' });
  }
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  function merge(base, over) {
    const out = structuredClone(base || {});
    for (const [k, v] of Object.entries(over || {})) {
      out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : structuredClone(v);
    }
    return out;
  }
  const slugify = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "account";

  function newAccount(name, template, existing) {
    const base = slugify(name);
    let id = base;
    let n = 2;
    while (existing.includes(id)) id = `${base}-${n++}`;
    const raw = structuredClone(template);
    delete raw.template_label;
    delete raw.template_description;
    Object.assign(raw, { id, name: name.trim(), enabled: false });
    const yt = raw.publish?.youtube;
    if (isObj(yt)) { yt.enabled = false; yt.secrets_prefix = ""; } // a copy must never upload to another channel
    return raw;
  }

  // Same rules as src/accounts.py validate() in the videos repository.
  function validate(raw, defs) {
    const p = [];
    const cfg = merge(defs, raw);
    const needText = (path, v, max = 400) => {
      if (typeof v !== "string" || !v.trim()) p.push(`${path} is required`);
      else if (v.length > max) p.push(`${path} is too long (max ${max} characters)`);
    };
    const needInt = (path, v, lo, hi) => {
      if (!Number.isInteger(v) || v < lo || v > hi) p.push(`${path} must be a whole number from ${lo} to ${hi}`);
    };
    const needList = (path, v, allowEmpty = true) => {
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x.trim())) p.push(`${path} must be a list of text items`);
      else if (!allowEmpty && !v.length) p.push(`${path} needs at least one item`);
    };

    if (!ID_RE.test(String(cfg.id ?? ""))) p.push("id must be 2-41 lowercase letters, numbers or dashes");
    needText("name", cfg.name, 60);
    needText("language", cfg.language, 40);
    if (!LOCALE_RE.test(String(cfg.locale ?? ""))) p.push("locale must look like en-US, en-IN or te-IN");
    needText("niche", cfg.niche);
    needText("audience", cfg.audience);
    if (String(cfg.closing_line ?? "").length > 140) p.push("closing_line is too long (max 140 characters)");
    needInt("videos_per_run", cfg.videos_per_run, 1, 6);

    const t = cfg.topics || {};
    const src = t.sources || {};
    needList("topics.evergreen", t.evergreen);
    needInt("topics.avoid_repeat_days", t.avoid_repeat_days, 0, 365);
    if (src.google_news?.enabled) needList("topics.sources.google_news.queries", src.google_news.queries, false);
    if (src.rss?.enabled) {
      const urls = src.rss.urls || [];
      needList("topics.sources.rss.urls", urls, false);
      if (urls.some((u) => !/^https?:\/\//.test(String(u)))) p.push("topics.sources.rss.urls must start with http:// or https://");
    }
    if (!Object.values(src).some((v) => isObj(v) && v.enabled) && !(t.evergreen || []).length) {
      p.push("turn on at least one topic source or add evergreen topics");
    }

    const s = cfg.script || {};
    needInt("script.min_words", s.min_words, 30, 400);
    needInt("script.max_words", s.max_words, 30, 400);
    if (Number.isInteger(s.min_words) && Number.isInteger(s.max_words) && s.min_words >= s.max_words) {
      p.push("script.min_words must be smaller than script.max_words");
    }
    needList("script.hook_styles", s.hook_styles, false);
    needList("script.banned_phrases", s.banned_phrases);

    const v = cfg.voice || {};
    needText("voice.name", v.name, 80);
    needList("voice.fallbacks", v.fallbacks);
    if (!RATE_RE.test(String(v.rate ?? ""))) p.push("voice.rate must look like +0%, -10% or +5%");

    const c = cfg.video?.caption || {};
    needText("video.caption.font", c.font, 80);
    needInt("video.caption.size", c.size, 40, 160);
    needInt("video.caption.words_per_group", c.words_per_group, 1, 6);
    needInt("video.caption.margin_v", c.margin_v, 0, 1500);
    for (const key of ["color", "highlight"]) {
      if (!COLOR_RE.test(String(c[key] ?? ""))) p.push(`video.caption.${key} must be an ASS color like &H00FFFFFF`);
    }
    needList("video.fallback_queries", cfg.video?.fallback_queries, false);
    const hk = cfg.video?.hook_text || {};
    needInt("video.hook_text.size", hk.size, 40, 200);
    needInt("video.hook_text.margin_v", hk.margin_v, 0, 1500);
    if (typeof hk.seconds !== "number" || !Number.isFinite(hk.seconds) || hk.seconds < 1 || hk.seconds > 6) {
      p.push("video.hook_text.seconds must be a number from 1 to 6");
    }
    if (!["stock", "explainer"].includes(cfg.video?.style ?? "stock")) p.push('video.style must be "stock" or "explainer"');
    if (!["edge", "elevenlabs", "clone"].includes(cfg.voice?.engine ?? "edge")) p.push('voice.engine must be "edge", "elevenlabs" or "clone"');
    const el = cfg.voice?.elevenlabs || {};
    const vid = String(el.voice_id || "");
    if (vid && !/^[A-Za-z0-9]{10,40}$/.test(vid)) p.push("voice.elevenlabs.voice_id must be the voice ID from ElevenLabs (letters and numbers)");
    if (cfg.voice?.engine === "elevenlabs" && !vid) p.push("voice.elevenlabs.voice_id is required when the narrator is ElevenLabs");
    if (!["eleven_multilingual_v2", "eleven_turbo_v2_5", "eleven_flash_v2_5", "eleven_v3", "eleven_v4"].includes(el.model_id ?? "eleven_multilingual_v2")) {
      p.push("voice.elevenlabs.model_id must be eleven_multilingual_v2, eleven_turbo_v2_5, eleven_flash_v2_5, eleven_v3 or eleven_v4");
    }
    if (typeof (el.emotion_tags ?? true) !== "boolean") p.push("voice.elevenlabs.emotion_tags must be true or false");
    for (const [key, lo, hi, dflt] of [["stability", 0, 1, 0.5], ["similarity_boost", 0, 1, 0.75], ["style", 0, 1, 0], ["speed", 0.7, 1.2, 1], ["tempo", 0.8, 1.3, 1]]) {
      const x = el[key] ?? dflt;
      if (typeof x !== "number" || !Number.isFinite(x) || x < lo || x > hi) p.push(`voice.elevenlabs.${key} must be a number from ${lo} to ${hi}`);
    }
    const vc = cfg.voice?.clone || {};
    if (!["chatterbox", "chatterbox-turbo"].includes(vc.model ?? "chatterbox")) p.push('voice.clone.model must be "chatterbox" or "chatterbox-turbo"');
    for (const [key, lo, hi] of [["exaggeration", 0.25, 1.5], ["cfg_weight", 0, 1]]) {
      const x = vc[key] ?? 0.5;
      if (typeof x !== "number" || !Number.isFinite(x) || x < lo || x > hi) p.push(`voice.clone.${key} must be a number from ${lo} to ${hi}`);
    }
    const smp = String(vc.sample || "");
    if (smp && (smp.includes("..") || /^[\/\\]/.test(smp) || smp.includes(":") || !/\.(wav|mp3|m4a|mp4|aac|ogg|opus|webm|flac)$/i.test(smp))) {
      p.push("voice.clone.sample must be an audio file path inside the repository, e.g. assets/money-decimal/voice/me.m4a");
    }
    const ex = cfg.explainer || {};
    if (!["short", "medium", "long"].includes(ex.length ?? "medium")) p.push('explainer.length must be "short", "medium" or "long"');
    needInt("explainer.words_per_group", ex.words_per_group ?? 3, 1, 6);
    needInt("explainer.fps", ex.fps ?? 30, 24, 60);
    if (typeof (ex.cover_motto ?? "") !== "string" || (ex.cover_motto ?? "").length > 40) p.push("explainer.cover_motto must be text of at most 40 characters");
    if (!["editorial", "paper"].includes(ex.style ?? "editorial")) p.push('explainer.style must be "editorial" or "paper"');
    if (![true, false, "keywords", "words", "off"].includes(ex.captions ?? true)) p.push("explainer.captions must be keywords, words or off");
    if (!["1080p30", "1080p60", "4k60", "4k60-true", "4k30-true"].includes(ex.quality ?? "1080p30")) p.push("explainer.quality must be 1080p30, 1080p60, 4k60, 4k60-true or 4k30-true");
    const mv = ex.music_volume ?? 0.07;
    if (typeof mv !== "number" || !Number.isFinite(mv) || mv < 0 || mv > 0.5) p.push("explainer.music_volume must be a number from 0 to 0.5");

    const pt = cfg.posting_times || {};
    needText("posting_times.timezone", pt.timezone, 60);
    for (const platform of PLATFORMS) {
      for (const day of ["weekday", "weekend"]) {
        const times = pt[platform]?.[day] ?? [];
        if (!Array.isArray(times) || times.some((x) => !TIME_RE.test(String(x)))) {
          p.push(`posting_times.${platform}.${day} must be times like 12:30 (24-hour)`);
        }
      }
    }

    const yt = cfg.publish?.youtube || {};
    if (!["private", "scheduled", "public"].includes(yt.mode)) p.push("publish.youtube.mode must be private, scheduled or public");
    const prefix = String(yt.secrets_prefix ?? "");
    if (prefix && !/^[A-Z][A-Z0-9_]*_$/.test(prefix)) {
      p.push("publish.youtube.secrets_prefix must be capitals/underscores ending in _, e.g. HISTORY_");
    }
    for (const platform of ["instagram", "facebook"]) {
      if (cfg.publish?.[platform]?.enabled) p.push(`publish.${platform}: auto-posting isn't built yet; leave it off and post manually`);
    }
    if (!validTz(pt.timezone)) p.push("posting_times.timezone must be a timezone like America/New_York or Asia/Kolkata");

    const auds = cfg.audiences;
    if (auds !== undefined && auds !== null) {
      if (!Array.isArray(auds)) {
        p.push("audiences must be a list");
      } else {
        const seen = new Set();
        auds.forEach((a, i) => {
          const where = `audiences[${i}]`;
          if (!isObj(a)) { p.push(`${where} must be a set of fields`); return; }
          const aid = String(a.id ?? "");
          if (!/^[a-z0-9][a-z0-9-]{0,20}$/.test(aid)) p.push(`${where}.id must be short lowercase letters, numbers or dashes`);
          else if (seen.has(aid)) p.push(`${where}.id '${aid}' is used twice`);
          seen.add(aid);
          needText(`${where}.label`, a.label, 30);
          needInt(`${where}.share`, a.share, 0, 100);
          needText(`${where}.target`, a.target, 200);
          if (String(a.notes ?? "").length > 600) p.push(`${where}.notes is too long (max 600 characters)`);
          if (a.trends_geo && !/^[A-Z]{2}$/.test(String(a.trends_geo))) p.push(`${where}.trends_geo must be a 2-letter country code like IN or US`);
          if (a.news_locale && !LOCALE_RE.test(String(a.news_locale))) p.push(`${where}.news_locale must look like en-IN or en-US`);
          if (a.timezone && !validTz(a.timezone)) p.push(`${where}.timezone must be a timezone like Asia/Kolkata or America/New_York`);
          for (const platform of PLATFORMS) {
            for (const day of ["weekday", "weekend"]) {
              const times = a.posting_times?.[platform]?.[day] ?? [];
              if (!Array.isArray(times) || times.some((x) => !TIME_RE.test(String(x)))) {
                p.push(`${where}.posting_times.${platform}.${day} must be times like 12:30 (24-hour)`);
              }
            }
          }
          needList(`${where}.evergreen`, a.evergreen || []);
          needList(`${where}.extra_hashtags`, a.extra_hashtags || []);
        });
        if (auds.length && !auds.some((a) => isObj(a) && Number.isInteger(a.share) && a.share > 0)) {
          p.push("audiences: give at least one audience a share above 0");
        }
      }
    }
    return p;
  }
  function validTz(name) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: String(name) }); return true; } catch (e) { return false; }
  }

  // ------------------------------------------------------------------ repository data
  const defaults = () => cached("defaults", 300, async () => fromYaml((await readFile("defaults.yaml")).text));

  const templates = () => cached("templates", 300, async () => {
    const out = {};
    const items = (await listDir("templates/accounts")).filter((i) => i.type === "file" && i.name.endsWith(".yaml"));
    await Promise.all(items.map(async (i) => { out[i.name.slice(0, -5)] = fromYaml((await readFile(i.path)).text); }));
    return out;
  });

  const accounts = () => cached("accounts", 30, async () => {
    const out = {};
    const items = (await listDir("accounts")).filter((i) => i.type === "file" && i.name.endsWith(".yaml"));
    await Promise.all(items.map(async (i) => {
      const { text, sha } = await readFile(i.path);
      if (text) out[i.name.slice(0, -5)] = { raw: fromYaml(text), sha };
    }));
    return out;
  });

  const history = (id) => cached(`history:${id}`, 30, async () => {
    const { text } = await readFile(`data/${id}/history.json`);
    return text ? (JSON.parse(text).videos || []) : [];
  });

  const posted = (id) => cached(`posted:${id}`, 30, async () => {
    const { text } = await readFile(`data/${id}/posted.json`);
    return text ? JSON.parse(text) : {};
  });

  // Deleted videos are listed here instead of being cut out of history.json, because the daily run
  // writes history.json and editing it from the browser could collide with a run saving at the same time.
  const deletedMarks = (id) => cached(`deleted:${id}`, 30, async () => {
    const { text } = await readFile(`data/${id}/deleted.json`);
    return text ? JSON.parse(text) : {};
  });
  const videoKey = (v) => v.asset || `entry-${String(v.created || "").replace(/[^0-9A-Za-z]/g, "")}`;
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, "+00:00");

  const releases = () => cached("releases", 60, async () => {
    const batch = await request(repoApi("/releases?per_page=100"));
    const found = {};
    for (const rel of batch) {
      found[rel.tag_name] = Object.fromEntries((rel.assets || []).map((a) => [a.name, { size: a.size, url: a.browser_download_url }]));
    }
    return found;
  });

  const runs = () => cached("runs", 8, async () => {
    const data = await request(repoApi(`/actions/workflows/${WORKFLOW}/runs?per_page=15`));
    return Promise.all((data.workflow_runs || []).map(async (r) => {
      const done = r.status === "completed";
      const jobs = await cached(`jobs:${r.id}`, done ? 1e9 : 8,
        async () => (await request(repoApi(`/actions/runs/${r.id}/jobs?per_page=50`))).jobs || []);
      return {
        id: r.id, number: r.run_number, title: r.display_title, event: r.event, status: r.status,
        conclusion: r.conclusion, url: r.html_url, started: r.run_started_at || r.created_at, updated: r.updated_at,
        jobs: jobs.filter((j) => j.name !== "plan").map((j) => ({
          account: j.name === "produce" ? "earlier single-account run" : j.name, // runs from before multi-account support
          status: j.status, conclusion: j.conclusion, started: j.started_at, completed: j.completed_at, url: j.html_url,
          steps: (j.steps || []).map((s) => ({ name: s.name, status: s.status, number: s.number })),
        })),
      };
    }));
  });

  // ------------------------------------------------------------------ live activity (videos being made)
  // The run writes progress.json to branch status/<account>; GitHub's job steps cover the time before
  // and after the Python part (setting up the machine, saving).
  const progressFile = (id) => cached(`progress:${id}`, 5, async () => {
    try {
      const text = await request(repoApi(`/contents/progress.json?ref=${encodeURIComponent(`status/${id}`)}`),
        { accept: "application/vnd.github.raw+json", text: true });
      return JSON.parse(text);
    } catch (e) {
      if (e.status === 404 || e instanceof SyntaxError) return null;
      throw e;
    }
  });

  function jobPhase(job) {
    if (job.status !== "in_progress") return "queued";
    const steps = job.steps || [];
    const make = steps.findIndex((s) => s.name === "Make videos");
    let current = steps.findIndex((s) => s.status === "in_progress");
    if (current < 0) current = steps.map((s) => s.status).lastIndexOf("completed");
    if (make < 0 || current < make) return "setup";
    return current === make ? "making" : "saving";
  }

  async function activity() {
    const [allRuns, accts] = await Promise.all([runs(), accounts()]);
    const ids = Object.keys(accts);
    const out = {};
    for (const r of allRuns) {
      if (r.status === "completed") continue;
      const named = /^Shorts: (.+)$/.exec(r.title || "")?.[1] || "";
      const live = r.jobs.filter((j) => ids.includes(j.account));
      if (!live.length) { // queued, or still deciding which accounts to run
        const forIds = ids.includes(named) ? [named]
          : named === "all enabled accounts" ? ids.filter((i) => accts[i].raw.enabled) : [];
        for (const id of forIds) out[id] = out[id] || { phase: "queued", run: r, videos: [] };
        continue;
      }
      for (const j of live) {
        if (j.status === "completed") continue; // this account is already done in this run
        const phase = jobPhase(j);
        let videos = [];
        if (phase === "making" || phase === "saving") {
          const prog = await progressFile(j.account).catch(() => null);
          if (prog && String(prog.run_id) === String(r.id)) videos = prog.videos || []; // ignore a previous run's file
        }
        out[j.account] = { phase, run: r, job: j, videos };
      }
    }
    return out;
  }

  // Preview copies live in branches previews/<account> (release files can't be streamed into a page).
  const previewBranches = () => cached("preview-branches", 60, async () => {
    const out = new Set();
    for (let page = 1; page <= 3; page++) {
      const batch = await request(repoApi(`/branches?per_page=100&page=${page}`));
      for (const b of batch) if (b.name.startsWith("previews/")) out.add(b.name.slice("previews/".length));
      if (batch.length < 100) break;
    }
    return out;
  });
  const previewFiles = (id) => cached(`previews:${id}`, 60, async () => { // Map: file name -> blob sha
    if (!(await previewBranches()).has(id)) return new Map();
    const items = await request(repoApi(`/contents?ref=${encodeURIComponent(`previews/${id}`)}`));
    return new Map((Array.isArray(items) ? items : []).filter((i) => i.type === "file").map((i) => [i.name, i.sha]));
  });
  const previewBlobs = new Map();
  function previewUrl(id, asset) {
    const key = `${id}/${asset}`;
    if (!previewBlobs.has(key)) {
      const p = request(repoApi(`/contents/${encodeURIComponent(`${asset}.mp4`)}?ref=${encodeURIComponent(`previews/${id}`)}`),
        { accept: "application/vnd.github.raw+json", blob: true })
        .then((b) => URL.createObjectURL(new Blob([b], { type: "video/mp4" })));
      previewBlobs.set(key, p);
      p.catch(() => previewBlobs.delete(key));
    }
    return previewBlobs.get(key);
  }

  function nextRun() {
    const now = new Date();
    const n = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CRON_UTC[0], CRON_UTC[1]));
    if (n <= now) n.setUTCDate(n.getUTCDate() + 1);
    return n.toISOString();
  }

  async function videos(id) {
    const [hist, post, rels, prev, gone] = await Promise.all([
      history(id), posted(id), releases().catch(() => ({})), previewFiles(id).catch(() => new Map()), deletedMarks(id),
    ]);
    return hist.filter((v) => !gone[videoKey(v)]).map((v) => {
      let download = null;
      if (v.release && v.asset) {
        const known = rels[v.release]?.[`${v.asset}.mp4`];
        download = {
          url: known?.url || `https://github.com/${auth.repo}/releases/download/${encodeURIComponent(v.release)}/${encodeURIComponent(v.asset)}.mp4`,
          size: known?.size || null,
        };
      }
      const coverAsset = v.release && v.asset ? rels[v.release]?.[`${v.asset}.cover.png`] : null;  // the reel cover image
      return {
        ...v, key: videoKey(v), status: v.status || (v.youtube_id ? "uploaded" : "unknown"), download, cover: coverAsset?.url || null,
        preview: !!v.asset && prev.has(`${v.asset}.mp4`), posted: post[v.asset || ""] || {},
      };
    }).sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  }

  async function summary(id, entry, allRuns, defs) {
    const cfg = merge(defs, entry.raw);
    const vids = await videos(id);
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const ready = vids.filter((v) => ["rendered", "uploaded"].includes(v.status) && !PLATFORMS.every((p) => v.posted?.[p]));
    let lastJob = null;
    for (const r of allRuns) {
      const j = r.jobs.find((x) => x.account === id);
      if (j) { lastJob = { ...j, run: r.number, run_url: r.url }; break; }
    }
    return {
      id, name: entry.raw.name, enabled: !!entry.raw.enabled, niche: cfg.niche, language: cfg.language, locale: cfg.locale,
      videos_per_run: cfg.videos_per_run, youtube_auto: !!cfg.publish?.youtube?.enabled, problems: validate(entry.raw, defs),
      audiences: (Array.isArray(cfg.audiences) ? cfg.audiences : []).map((a) => ({ id: a.id, label: a.label, share: a.share })),
      style: cfg.video?.style || "stock", length: cfg.explainer?.length || "medium",
      stats: {
        total: vids.length, ready: ready.length,
        this_week: vids.filter((v) => (v.created || "") >= weekAgo).length,
        failed: vids.filter((v) => v.status === "failed").length,
      },
      last_job: lastJob,
    };
  }

  async function state(refresh = false) {
    if (refresh) invalidate();
    const errors = [];
    const [defs, accts, tpls, allRuns] = await Promise.all([
      defaults(), accounts(),
      templates().catch((e) => { errors.push(`Couldn't read templates: ${e.message}`); return {}; }),
      runs().catch((e) => { errors.push(`Couldn't read runs: ${e.message}`); return []; }),
    ]);
    const ids = Object.keys(accts).sort((a, b) => (!accts[a].raw.enabled - !accts[b].raw.enabled) || a.localeCompare(b));
    const sums = await Promise.all(ids.map((id) => summary(id, accts[id], allRuns, defs)
      .catch((e) => { errors.push(`${id}: ${e.message}`); return null; })));
    const tlist = Object.entries(tpls)
      .sort(([a], [b]) => ((a === "blank") - (b === "blank")) || a.localeCompare(b))
      .map(([key, t]) => ({ key, label: t.template_label || key, description: t.template_description || "" }));
    return { repo: auth.repo, accounts: sums.filter(Boolean), templates: tlist, runs: allRuns.slice(0, 10), next_run: nextRun(), errors };
  }

  async function account(id) {
    const [accts, defs] = await Promise.all([accounts(), defaults()]);
    const entry = accts[id];
    if (!entry) throw new GitHubError(404, `Unknown account '${id}'`);
    return { raw: structuredClone(entry.raw), merged: merge(defs, entry.raw), problems: validate(entry.raw, defs) };
  }

  // ------------------------------------------------------------------ actions
  async function saveAccount(id, raw) {
    const [accts, defs] = await Promise.all([accounts(), defaults()]);
    const entry = accts[id];
    if (!entry) throw new GitHubError(404, `Unknown account '${id}'`);
    if (raw.id !== id) return { ok: false, errors: ["The account id can't be changed. Create a new account instead."] };
    const problems = validate(raw, defs);
    if (problems.length) return { ok: false, errors: problems };
    try {
      await writeFile(`accounts/${id}.yaml`, toYaml(raw), `Update settings: ${raw.name}`, entry.sha);
    } catch (e) {
      if (e.conflict) return { ok: false, errors: ["These settings were changed somewhere else since you opened them. Reload the page and try again."] };
      throw e;
    }
    invalidate("accounts");
    return { ok: true };
  }

  async function createAccount({ name, template, clone_from: cloneFrom }) {
    name = String(name || "").trim();
    if (!name) return { ok: false, errors: ["Give the account a name"] };
    const [accts, defs, tpls] = await Promise.all([accounts(), defaults(), templates()]);
    const source = cloneFrom ? accts[cloneFrom]?.raw : tpls[template || "blank"];
    if (!source) return { ok: false, errors: ["Unknown template or account"] };
    const raw = newAccount(name, source, Object.keys(accts));
    const problems = validate(raw, defs);
    if (problems.length) return { ok: false, errors: problems };
    try {
      await writeFile(`accounts/${raw.id}.yaml`, toYaml(raw), `Add account: ${name}`);
    } catch (e) {
      if (e.conflict) return { ok: false, errors: ["An account with that id was just created elsewhere. Reload and try again."] };
      throw e;
    }
    invalidate("accounts");
    return { ok: true, id: raw.id };
  }

  async function archiveAccount(id) {
    const entry = (await accounts())[id];
    if (!entry) throw new GitHubError(404, `Unknown account '${id}'`);
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    await writeFile(`accounts/_archived/${id}-${stamp}.yaml`, toYaml(entry.raw), `Archive account: ${entry.raw.name}`);
    await deleteFile(`accounts/${id}.yaml`, `Remove account: ${entry.raw.name}`, entry.sha);
    invalidate("accounts");
    return { ok: true };
  }

  async function setPosted(id, asset, platform, value) {
    if (!PLATFORMS.includes(platform) || !/^[A-Za-z0-9._-]{1,120}$/.test(String(asset))) {
      return { ok: false, errors: ["Bad asset or platform"] };
    }
    const path = `data/${id}/posted.json`;
    for (let attempt = 0; attempt < 3; attempt++) { // read-modify-write; retry if a parallel save got in first
      const { text, sha } = await readFile(path);
      const data = text ? JSON.parse(text) : {};
      const marks = data[asset] || (data[asset] = {});
      if (value) marks[platform] = nowIso();
      else delete marks[platform];
      try {
        await writeFile(path, JSON.stringify(data, null, 2), `Mark ${platform} ${value ? "posted" : "not posted"}: ${asset}`, sha);
        invalidate(`posted:${id}`);
        return { ok: true, posted: marks };
      } catch (e) {
        if (!e.conflict) throw e;
      }
    }
    return { ok: false, errors: ["Couldn't save, please try again."] };
  }

  async function deleteVideo(id, v) {
    const key = videoKey(v);
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(key)) return { ok: false, errors: ["Can't identify this video"] };
    // 1. Hide it first, so the app never shows a video whose files are already gone.
    const path = `data/${id}/deleted.json`;
    for (let attempt = 0; ; attempt++) {
      const { text, sha } = await readFile(path);
      const data = text ? JSON.parse(text) : {};
      data[key] = { deleted_at: nowIso(), title: v.title || null, topic: v.topic || null };
      try {
        await writeFile(path, JSON.stringify(data, null, 2), `Delete video: ${v.title || key}`, sha);
        break;
      } catch (e) {
        if (!e.conflict || attempt >= 2) throw e;
      }
    }
    invalidate(`deleted:${id}`);
    const warnings = [];

    // 2. The full-quality files in its release; the release itself too once it's empty.
    if (v.release && v.asset) {
      try {
        const rel = await request(repoApi(`/releases/tags/${encodeURIComponent(v.release)}`));
        const all = rel.assets || [];
        const mine = all.filter((a) => a.name.startsWith(`${v.asset}.`));
        for (const a of mine) await request(repoApi(`/releases/assets/${a.id}`), { method: "DELETE" });
        if (mine.length === all.length) {
          await request(repoApi(`/releases/${rel.id}`), { method: "DELETE" });
          await request(repoApi(`/git/refs/tags/${encodeURIComponent(v.release)}`), { method: "DELETE" }).catch(() => {});
        }
      } catch (e) {
        if (e.status !== 404) warnings.push(`the full video couldn't be removed (${e.message})`);
      }
      invalidate("releases");
    }

    // 3. Its preview copy.
    const name = `${v.asset}.mp4`;
    const sha = v.asset ? (await previewFiles(id).catch(() => new Map())).get(name) : null;
    if (sha) {
      const who = await identity();
      const del = (blobSha) => request(repoApi(`/contents/${encodeURIComponent(name)}`), {
        method: "DELETE", body: { message: `Delete preview: ${v.title || v.asset}`, sha: blobSha, branch: `previews/${id}`, committer: who, author: who },
      });
      try {
        await del(sha);
      } catch (e) {
        if (e.status === 409 || e.status === 422) { // the branch moved: fetch the current sha and retry once
          try {
            const meta = await request(repoApi(`/contents/${encodeURIComponent(name)}?ref=${encodeURIComponent(`previews/${id}`)}`));
            await del(meta.sha);
          } catch (e2) {
            if (e2.status !== 404) warnings.push(`the preview couldn't be removed (${e2.message})`);
          }
        } else if (e.status !== 404) {
          warnings.push(`the preview couldn't be removed (${e.message})`);
        }
      }
      invalidate(`previews:${id}`);
    }
    return { ok: true, warnings };
  }

  async function generate(id, { count, upload, audience, topic, prompt, length }) {
    count = Number(count) || 1;
    if (count < 1 || count > 6) return { ok: false, errors: ["Count must be 1 to 6"] };
    topic = String(topic || "").replace(/\s+/g, " ").trim();
    prompt = String(prompt || "").replace(/\s+/g, " ").trim();
    if (topic.length > 200) return { ok: false, errors: ["The topic must be 200 characters or fewer"] };
    if (prompt.length > 1000) return { ok: false, errors: ["Extra instructions must be 1,000 characters or fewer"] };
    if (prompt && !topic) return { ok: false, errors: ["Write a topic too: extra instructions go with a topic"] };
    if (length && !["short", "medium", "long"].includes(length)) return { ok: false, errors: ["Unknown length"] };
    const inputs = { account: id, count: String(count), upload: upload ? "true" : "false" };
    if (audience) inputs.audience = String(audience);
    if (topic) inputs.topic = topic;
    if (prompt) inputs.prompt = prompt;
    if (length) inputs.length = length;
    await request(repoApi(`/actions/workflows/${WORKFLOW}/dispatches`), { method: "POST", body: { ref: "main", inputs } });
    invalidate("runs");
    return { ok: true };
  }

  // ------------------------------------------------------------------ voices (static files in this site)
  const voiceList = () => cached("voices", 1e9, async () => {
    const r = await fetch("voices.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("voices.json is missing from the site");
    return r.json();
  });
  async function voices(locale) {
    const all = await voiceList();
    const lang = String(locale).split("-")[0];
    const exact = all.filter((v) => v.locale === locale);
    return exact.length ? exact : all.filter((v) => v.locale.startsWith(lang + "-"));
  }
  const sampleUrl = (voice) => `samples/${encodeURIComponent(voice)}.mp3`;

  return {
    init, connect, signOut, lastRepo, connected: () => !!auth, repo: () => auth?.repo,
    state, account, videos, activity, saveAccount, createAccount, archiveAccount, setPosted, deleteVideo, generate,
    voices, sampleUrl, previewUrl, invalidate, PLATFORMS, GitHubError,
  };
})();
