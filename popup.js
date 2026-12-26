const $ = (id) => document.getElementById(id);
const ask = (type, data = {}) => chrome.runtime.sendMessage({ type, ...data });
let shownLog = '';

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
  const answer = await ask('start', { preview });
  if (answer?.error) note(answer.error);
  refresh();
}

$('start').addEventListener('click', () => begin(false));
$('preview').addEventListener('click', () => begin(true));
$('stop').addEventListener('click', async () => { await ask('stop'); refresh(); });
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
refresh();
setInterval(refresh, 1000);
