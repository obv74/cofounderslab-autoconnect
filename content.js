// Drives the CoFoundersLab page. Runs only in the tab the extension started.
//
// Never click "Cancel" in the invite popup: on this site it submits the form
// and the invitation is sent. To abandon a popup, reload the page instead.
(() => {
  class Stopped extends Error {}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const textOf = (el) => (el?.innerText || '').trim();

  async function ask(type, data = {}) {
    const answer = await chrome.runtime.sendMessage({ type, ...data });
    if (!answer?.active) throw new Stopped(answer?.finalStatus || answer?.error || 'Stopped');
    return answer;
  }

  async function waitFor(check, timeoutMs) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const value = check();
      if (value) return value;
      if (Date.now() > end) return null;
      await sleep(250);
    }
  }

  // Leaves this page. The script starts again on the next one.
  async function leaveTo(url) {
    if (url) location.assign(url); else location.reload();
    await sleep(60000);
    throw new Stopped('The page did not load');
  }

  // ---- the site's hourly limit message ----
  // "You can send up to 50 connection requests an hour. Please try again later."
  // It is shown only for a few seconds, so watch for it instead of looking now and then.
  const LIMIT = /up to \d+ connection requests?|connection requests? (?:an|per) hour/i;
  let limitSeen = false;
  function saysLimit(node) {
    if (!LIMIT.test(node.textContent)) return false;
    // The site's own scripts can contain the same words. Count only text on the page.
    if (node.nodeType === Node.TEXT_NODE) return !node.parentElement?.closest('script, style, textarea');
    const copy = document.createElement('div');
    copy.append(node.cloneNode(true));
    copy.querySelectorAll('script, style, textarea').forEach((el) => el.remove());
    return LIMIT.test(copy.textContent);
  }
  new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) {
      const fresh = type === 'characterData' ? [target] : [...addedNodes];
      if (fresh.some(saysLimit)) limitSeen = true;
    }
  }).observe(document.documentElement, { childList: true, characterData: true, subtree: true });

  // ---- small status box on the page ----
  let box;
  function show(text, running = true) {
    if (!box) {
      const host = document.createElement('div');
      host.id = 'cfl-auto-connect';
      host.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483647';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>
        div{display:flex;gap:12px;align-items:center;max-width:380px;padding:10px 14px;border-radius:10px;
          background:#fff;color:#14202b;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.35)}
        button{border:0;border-radius:6px;padding:6px 12px;background:#b3261e;color:#fff;font:inherit;cursor:pointer}
      </style><div role="status"><span></span><button type="button">Stop</button></div>`;
      box = { host, label: root.querySelector('span'), button: root.querySelector('button') };
      box.button.addEventListener('click', () => {
        box.label.textContent = 'Stopping…';
        chrome.runtime.sendMessage({ type: 'stop' });
      });
    }
    if (!box.host.isConnected) document.documentElement.append(box.host);
    box.label.textContent = text;
    box.button.hidden = !running;
  }

  async function status(text) {
    show(text);
    await ask('status', { text });
  }

  // ---- reading the page ----
  const pagination = () => document.querySelector('nav[aria-label="Pagination"]');
  const pageNumber = () => textOf(pagination()?.querySelector('[aria-current="page"]'));

  function cards() {
    return [...document.querySelectorAll('li')].flatMap((li) => {
      const link = li.querySelector('a[href^="/profile/"]');
      if (!link) return [];
      const buttons = [...li.querySelectorAll('button')];
      return [{
        li,
        id: link.getAttribute('href'),
        name: textOf(link).replace(/\s+/g, ' '),
        buttons,
        connect: buttons.find((b) => textOf(b) === 'Connect' && !b.disabled),
      }];
    });
  }

  // "Connect" appears a moment after the cards do. Wait until every card has its second
  // button, or, since existing connections may never get one, until nothing changes for 6s.
  function whenCardsReady() {
    let last = '';
    let since = Date.now();
    return () => {
      const list = cards();
      if (!list.length) return null;
      if (list.every((c) => c.buttons.length >= 2)) return list;
      const now = list.map((c) => `${c.id}:${c.buttons.length}`).join();
      if (now !== last) { last = now; since = Date.now(); }
      return Date.now() - since > 6000 ? list : null;
    };
  }

  const invitePopup = () => {
    const dialog = document.querySelector('[role="dialog"]');
    const field = dialog?.querySelector('textarea[name="message"]');
    if (!field) return null;
    const send = [...dialog.querySelectorAll('button')].find((b) => textOf(b) === 'Send');
    return send ? { dialog, field, send } : null;
  };

  const siteNotice = () => textOf(document.querySelector('section[aria-label^="Notifications"]')).replace(/\s+/g, ' ');

  // The site is a React app: set the value the way typing would.
  function type(field, value) {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    field.focus();
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function personalise(template, name) {
    const proper = (w) => w.charAt(0).toUpperCase() + w.slice(1);
    const words = name.split(' ').filter(Boolean).map(proper);
    return template.replace(/\{firstName\}/gi, () => words[0] || 'there').replace(/\{name\}/gi, () => words.join(' ') || 'there');
  }

  // ---- steps ----
  async function logIn() {
    const form = await waitFor(() => {
      const password = document.querySelector('form input[name="password"]');
      const email = password?.form.querySelector('input[name="email"]');
      const button = password?.form.querySelector('button[type="submit"]');
      return email && button ? { email, password, button } : null;
    }, 20000);
    if (!form) return ask('finish', { reason: 'Could not find the login form' });
    const login = await ask('credentials');
    if (!login.email) return ask('finish', { reason: login.error || 'No login saved' });
    show('Logging in…');
    type(form.email, login.email);
    type(form.password, login.password);
    await sleep(600);
    form.button.click();
    const left = await waitFor(() => location.pathname !== '/login', 30000);
    if (!left) {
      const notice = siteNotice();
      await ask('finish', { reason: `Login did not work${notice ? `: ${notice}` : ''}. Check Settings, or log in yourself, then start again` });
    }
    await sleep(1500);
  }

  async function countdown(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await status(`Next invite in ${Math.ceil((end - Date.now()) / 1000)}s`);
      await sleep(Math.min(1000, Math.max(0, end - Date.now())));
    }
  }

  // The background reloads this page when the break is over.
  async function takeBreak(until) {
    const at = new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    for (;;) {
      const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60000));
      await status(`Hourly limit reached. Continuing at ${at} (${minutes} min left)`);
      await sleep(1000);
    }
  }

  async function invite(id, template) {
    const card = cards().find((c) => c.id === id);
    if (!card?.connect) return;
    const { name } = card;
    await status(`Inviting ${name}…`);
    card.li.scrollIntoView({ block: 'center' });
    await sleep(700);
    limitSeen = false;
    card.connect.click();

    // Reloading afterwards is the safe way to drop an open popup.
    const takeLimit = async (attempted) => {
      await ask('limited', { id, name, attempted });
      return leaveTo();
    };
    const popup = await waitFor(() => limitSeen || invitePopup(), 10000);
    if (limitSeen) return takeLimit(false);
    if (!popup) {
      const notice = siteNotice();
      await ask('failed', { id, name, reason: notice || 'the message popup did not open' });
      return leaveTo();
    }
    const first = name.split(' ')[0].toLowerCase();
    if (!textOf(popup.dialog).toLowerCase().includes(first)) {
      await ask('failed', { id, name, reason: 'the popup was for someone else' });
      return leaveTo();
    }
    const text = personalise(template, name);
    type(popup.field, text);
    await sleep(1200);
    const ready = invitePopup();
    if (!ready || ready.field.value !== text || ready.send.disabled) {
      await ask('failed', { id, name, reason: 'the message could not be filled in' });
      return leaveTo();
    }

    const allowed = await ask('sending', { id }); // also stops here if Stop was pressed
    if (!allowed.ok) return leaveTo();
    ready.send.click();

    const done = await waitFor(() => {
      if (limitSeen) return true;
      const now = cards().find((c) => c.id === id);
      return !invitePopup() && now && !now.connect && now.buttons.length >= 2;
    }, 15000);
    // The card can turn to "Pending" just before the site refuses, so allow a moment.
    if (done && !limitSeen) await sleep(2000);
    if (limitSeen) return takeLimit(true);
    if (done) {
      await ask('sent', { id, name });
      return;
    }
    const notice = siteNotice();
    await ask('failed', { id, name, reason: notice || 'the site did not confirm the invitation' });
    return leaveTo();
  }

  async function nextPage() {
    const next = [...(pagination()?.querySelectorAll('button') || [])].find((b) => textOf(b) === 'Next');
    if (!next || next.disabled) return ask('finish', { reason: 'Finished: no more pages' });
    const before = { page: pageNumber(), ids: cards().map((c) => c.id).join() };
    await status('Going to the next page…');
    next.click();
    const moved = await waitFor(() => {
      const ids = cards().map((c) => c.id).join();
      return pageNumber() !== before.page && ids && ids !== before.ids;
    }, 25000);
    if (!moved) {
      await ask('failed', { reason: 'the next page did not load' });
      if (pageNumber() !== before.page) await ask('onSearch', { url: location.href });
      return leaveTo();
    }
    await sleep(1000);
  }

  async function workOnSearch(hello) {
    show('Loading people…');
    const ready = whenCardsReady();
    const list = await waitFor(() => location.pathname !== '/search' || ready(), 25000);
    if (location.pathname !== '/search') return;
    if (!list) {
      await ask('failed', { reason: 'no people were shown on the search page' });
      return leaveTo();
    }
    await ask('onSearch', { url: location.href });

    if (hello.preview) {
      const items = cards().filter((c) => c.connect).map((c) => {
        c.li.style.outline = '3px solid #0ea5e9';
        return { id: c.id, name: c.name, text: personalise(hello.message, c.name) };
      });
      return ask('previewed', { items });
    }

    const plan = await ask('plan', { ids: cards().filter((c) => c.connect).map((c) => c.id) });
    if (plan.breakUntil) return takeBreak(plan.breakUntil);
    if (!plan.next) return nextPage();
    await countdown(plan.waitMs);
    return invite(plan.next, hello.message);
  }

  async function run() {
    const first = await chrome.runtime.sendMessage({ type: 'hello' });
    if (!first?.active) return;
    show(first.status);
    try {
      for (;;) {
        const hello = await ask('hello');
        if (location.pathname === '/login') await logIn();
        else if (location.pathname === '/search') await workOnSearch(hello);
        else await leaveTo(hello.resumeUrl);
      }
    } catch (e) {
      const reloaded = !chrome.runtime?.id;
      if (!reloaded && !(e instanceof Stopped)) {
        await chrome.runtime.sendMessage({ type: 'finish', reason: `Stopped by an error: ${e.message}` }).catch(() => {});
      }
      show(reloaded ? 'Stopped: the extension was reloaded' : e.message, false);
      // An open invite popup is only safe to drop by reloading.
      if (invitePopup()) location.reload();
    }
  }

  run();
})();
