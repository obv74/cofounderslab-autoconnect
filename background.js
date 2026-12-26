// Owns all state. The page script only gets what it needs, by message.
const SITE = 'https://cofounderslab.com';
const HOSTS = ['cofounderslab.com', 'www.cofounderslab.com'];

const SILENT_MS = 3 * 60000; // the page normally reports far more often than this

const DEFAULTS = {
  email: '',
  password: '',
  message: "Hi {firstName}, I came across your profile and I'd like to connect.",
  dailyLimit: null,
  limitBreak: 70, // minutes to wait after the site's hourly limit message
  minDelay: 30,
  maxDelay: 90,
};

// Page scripts cannot read the stored password directly.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

// An empty daily limit means no limit.
const limitReached = (s) => !!s.settings.dailyLimit && s.daily.count >= s.settings.dailyLimit;

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const today = () => new Date().toLocaleDateString('en-CA');

async function load() {
  const d = await chrome.storage.local.get(['settings', 'run', 'daily', 'contacted', 'log', 'resumeUrl']);
  return {
    settings: { ...DEFAULTS, ...d.settings },
    run: d.run || { active: false, status: 'Not running' },
    daily: d.daily?.date === today() ? d.daily : { date: today(), count: 0 },
    contacted: d.contacted || {},
    log: d.log || [],
    resumeUrl: d.resumeUrl || `${SITE}/search`,
  };
}

function addLog(s, text) {
  s.log = [{ at: Date.now(), text }, ...s.log].slice(0, 200);
}

function stop(s, reason) {
  if (!s.run.active) return;
  s.run.active = false;
  s.run.status = reason;
  addLog(s, reason);
}

function urlOf(value) {
  try { return new URL(value); } catch { return null; }
}

// Works on the text so the site's own filter parameters stay exactly as they are.
function pageOf(url) {
  return Number(/[?&]page=(\d+)/.exec(url)?.[1]) || 1;
}

function withPage(url, page) {
  const u = new URL(url);
  const rest = u.search.slice(1).split('&').filter((part) => part && !part.startsWith('page='));
  u.search = [...rest, `page=${page}`].join('&');
  return u.href;
}

// The search tab the user is looking at, if any, so their filters are kept.
async function openSearchTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return isSearch(tab?.url) ? tab : null;
}

function isSearch(value) {
  const u = urlOf(value);
  return !!u && u.protocol === 'https:' && HOSTS.includes(u.hostname) && u.pathname === '/search';
}

const handlers = {
  // ---- from the popup ----
  async state(s) {
    const { settings, run, daily, log } = s;
    const url = run.active ? s.resumeUrl : (await openSearchTab())?.url || s.resumeUrl;
    return {
      run,
      page: pageOf(url),
      sentToday: daily.count,
      dailyLimit: settings.dailyLimit,
      hasLogin: !!(settings.email && settings.password),
      hasMessage: !!settings.message.trim(),
      log: log.slice(0, 30),
    };
  },

  async start(s, msg) {
    if (s.run.active) return { error: 'Already running.' };
    if (!s.settings.message.trim()) return { error: 'Write a message in Settings first.' };
    if (!msg.preview && limitReached(s)) {
      return { error: `Today's limit of ${s.settings.dailyLimit} is already reached.` };
    }
    const current = await openSearchTab();
    const from = current?.url || s.resumeUrl;
    const page = Number.isInteger(msg.page) && msg.page > 0 ? msg.page : pageOf(from);
    s.resumeUrl = page === pageOf(from) ? from : withPage(from, page);
    // A new tab's page waits for this handler to finish, because messages are handled in order.
    const tab = current || await chrome.tabs.create({ url: s.resumeUrl });
    // Chrome must not unload the tab during a long break.
    await chrome.tabs.update(tab.id, { autoDiscardable: false });
    s.run = {
      active: true, preview: !!msg.preview, tabId: tab.id, sent: 0, failures: 0,
      loginTries: 0, nextAt: 0, breakUntil: 0, seenAt: Date.now(), revived: 0, skipped: [], status: 'Starting…',
    };
    addLog(s, msg.preview ? `Preview of page ${page} started (nothing will be sent)` : `Started from page ${page}`);
    await chrome.alarms.create('watchdog', { periodInMinutes: 1 });
    return {
      ok: true,
      after: async () => {
        if (!current) return;
        if (current.url === s.resumeUrl) await chrome.tabs.reload(tab.id);
        else await chrome.tabs.update(tab.id, { url: s.resumeUrl });
      },
    };
  },

  async stop(s) {
    stop(s, 'Stopped by you');
    return { ok: true };
  },

  // ---- from the page script, in the tab that is running ----
  async hello(s) {
    return {
      active: true, preview: s.run.preview, message: s.settings.message,
      resumeUrl: s.resumeUrl, status: s.run.status,
    };
  },

  async credentials(s, msg, sender) {
    const u = urlOf(sender.url);
    if (!u || !HOSTS.includes(u.hostname) || sender.frameId !== 0) return { error: 'Wrong page.' };
    if (!s.settings.email || !s.settings.password) {
      stop(s, 'Login needed: add your email and password in Settings, or log in yourself, then start again');
      return {};
    }
    if (s.run.loginTries >= 1) {
      stop(s, 'Login did not work. Check your email and password, or log in yourself, then start again');
      return {};
    }
    s.run.loginTries += 1;
    s.run.status = 'Logging in…';
    return { email: s.settings.email, password: s.settings.password };
  },

  async onSearch(s, msg) {
    if (isSearch(msg.url)) s.resumeUrl = msg.url;
    s.run.loginTries = 0;
    return { ok: true };
  },

  async status(s, msg) {
    s.run.status = String(msg.text);
    return { ok: true };
  },

  // Who on this page may be contacted, and how long to wait first.
  async plan(s, msg) {
    if (!s.run.preview && limitReached(s)) {
      stop(s, `Daily limit reached (${s.settings.dailyLimit})`);
      return {};
    }
    if (s.run.breakUntil) return { breakUntil: s.run.breakUntil };
    const next = msg.ids.find((id) => !s.contacted[id] && !s.run.skipped.includes(id));
    return { next: next || null, waitMs: Math.max(0, s.run.nextAt - Date.now()) };
  },

  // Recorded just before Send is clicked, so a crash can never message someone twice.
  async sending(s, msg) {
    if (s.run.preview) return { error: 'Preview never sends.' };
    if (s.contacted[msg.id] || limitReached(s)) return { error: 'Not allowed.' };
    const min = Math.max(1, s.settings.minDelay);
    const max = Math.max(min, s.settings.maxDelay);
    s.contacted[msg.id] = Date.now();
    s.daily.count += 1;
    s.run.nextAt = Date.now() + (min + Math.random() * (max - min)) * 1000;
    return { ok: true };
  },

  async sent(s, msg) {
    s.run.sent += 1;
    s.run.failures = 0;
    addLog(s, `Invited ${msg.name}`);
    return { ok: true };
  },

  // The site refused because of its hourly limit: this person was not invited,
  // so forget the attempt, take a break, and try them again afterwards.
  async limited(s, msg) {
    if (msg.attempted && s.contacted[msg.id]) {
      delete s.contacted[msg.id];
      s.daily.count = Math.max(0, s.daily.count - 1);
    }
    s.run.failures = 0;
    s.run.breakUntil = Date.now() + s.settings.limitBreak * 60000;
    await chrome.alarms.create('break-over', { when: s.run.breakUntil });
    addLog(s, `CoFoundersLab's hourly limit reached. Break until ${clock(s.run.breakUntil)}, then ${msg.name} is tried again`);
    return { ok: true };
  },

  async failed(s, msg) {
    if (msg.id) s.run.skipped.push(msg.id);
    s.run.failures += 1;
    addLog(s, `Problem${msg.name ? ` with ${msg.name}` : ''}: ${msg.reason}`);
    if (s.run.failures >= 3) stop(s, `Stopped after 3 problems in a row. Last: ${msg.reason}`);
    return { ok: true };
  },

  async previewed(s, msg) {
    const items = msg.items.filter((item) => !s.contacted[item.id]);
    for (const item of [...items].reverse()) addLog(s, `Would invite ${item.name}: “${item.text}”`);
    stop(s, `Preview done: ${items.length} people on this page, nothing sent`);
    return {};
  },

  async finish(s, msg) {
    stop(s, String(msg.reason));
    return {};
  },
};

const FROM_POPUP = new Set(['state', 'start', 'stop']);

// One message at a time, so counters are never overwritten by a parallel update.
let queue = Promise.resolve();
function inOrder(job) {
  const result = queue.then(job);
  queue = result.catch(() => {});
  return result;
}

async function save(s) {
  if (!s.run.active || !s.run.breakUntil) await chrome.alarms.clear('break-over');
  if (!s.run.active) await chrome.alarms.clear('watchdog');
  const { run, daily, contacted, log, resumeUrl } = s;
  await chrome.storage.local.set({ run, daily, contacted, log, resumeUrl });
  await chrome.action.setBadgeText({ text: run.active ? 'ON' : '' });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!Object.hasOwn(handlers, msg?.type)) return false;
  inOrder(async () => {
    const s = await load();
    const fromPage = !sender.url?.startsWith(chrome.runtime.getURL(''));
    if (fromPage && msg.type !== 'stop') {
      if (FROM_POPUP.has(msg.type)) return { error: 'Not allowed.' };
      if (!s.run.active || sender.tab?.id !== s.run.tabId) return { active: false };
      s.run.seenAt = Date.now();
      s.run.revived = 0;
    }
    const { after, ...answer } = await handlers[msg.type](s, msg, sender);
    await save(s);
    if (after) await after();
    return { active: s.run.active, finalStatus: s.run.active ? undefined : s.run.status, ...answer };
  }).then(reply, (e) => reply({ active: false, error: e.message }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => inOrder(async () => {
  const s = await load();
  if (s.run.active && s.run.tabId === tabId) {
    stop(s, 'Stopped: the CoFoundersLab tab was closed');
    await save(s);
  }
}));

// After a break, reload so the page and the login are fresh, then carry on.
async function endBreak(s) {
  if (!s.run.active || !s.run.breakUntil || Date.now() < s.run.breakUntil - 1000) return;
  s.run.breakUntil = 0;
  addLog(s, 'Break over, continuing');
  await save(s);
  await chrome.tabs.update(s.run.tabId, { url: s.resumeUrl });
}

// If the page goes silent (failed to load, internet dropped), load it again.
async function revive(s) {
  if (!s.run.active || Date.now() - s.run.seenAt < SILENT_MS) return;
  s.run.revived += 1;
  s.run.seenAt = Date.now();
  if (s.run.revived > 10) stop(s, 'Stopped: CoFoundersLab could not be loaded');
  else addLog(s, 'The page stopped responding, loading it again');
  await save(s);
  if (s.run.active) await chrome.tabs.update(s.run.tabId, { url: s.resumeUrl });
}

chrome.alarms.onAlarm.addListener(({ name }) => inOrder(async () => {
  const s = await load();
  if (name === 'break-over') await endBreak(s);
  if (name === 'watchdog') await revive(s);
}));

// A run never continues by itself after the browser restarts.
chrome.runtime.onStartup.addListener(() => inOrder(async () => {
  const s = await load();
  stop(s, 'Stopped: the browser was restarted');
  await save(s);
}));

chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => inOrder(async () => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
  const { version } = chrome.runtime.getManifest();
  const s = await load();
  // Reloading the extension disconnects the page script, so the run cannot go on.
  stop(s, 'Stopped: the extension was reloaded');
  if (reason === 'update' && previousVersion !== version) addLog(s, `Updated from v${previousVersion} to v${version}`);
  await save(s);
}));
