const $ = (id) => document.getElementById(id);
const ask = (type, data = {}) => chrome.runtime.sendMessage({ type, ...data });
let shownLog = '';
let wasActive = true; // fills the page box on opening and after each run

$('version').textContent = `v${chrome.runtime.getManifest().version}`;

function note(text) {
  $('note').textContent = text || '';
  $('note').hidden = !text;
}

async function refresh() {
  const s = await ask('state');
  if (!s?.run) return;
  $('status').textContent = s.run.status;
  $('count').textContent = s.dailyLimit
    ? `${s.sentToday} of ${s.dailyLimit} invites sent today`
    : `${s.sentToday} invites sent today, no daily limit`;
  if (s.run.active) $('count').textContent += ` · page ${s.page}`;
  if (wasActive && !s.run.active) $('page').value = s.page;
  wasActive = s.run.active;
  $('from').hidden = s.run.active;
  $('start').hidden = $('preview').hidden = s.run.active;
  $('stop').hidden = !s.run.active;
  const key = JSON.stringify(s.log);
  if (key === shownLog) return;
  shownLog = key;
  $('log').replaceChildren(...s.log.map((entry) => {
    const li = document.createElement('li');
    const time = new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    li.textContent = `${time}  ${entry.text}`;
    return li;
  }));
}

async function begin(preview) {
  note('');
  const page = Number($('page').value);
  if (!Number.isInteger(page) || page < 1) {
    note('Enter a page number, 1 or higher.');
    return;
  }
  const answer = await ask('start', { preview, page });
  if (answer?.error) note(answer.error);
  refresh();
}

$('start').addEventListener('click', () => begin(false));
$('preview').addEventListener('click', () => begin(true));
$('stop').addEventListener('click', async () => { await ask('stop'); refresh(); });
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
refresh();
setInterval(refresh, 1000);
