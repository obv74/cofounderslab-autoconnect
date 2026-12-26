const $ = (id) => document.getElementById(id);
const TEXT = ['email', 'password', 'message'];
const NUMBERS = ['dailyLimit', 'limitBreak', 'minDelay', 'maxDelay'];
const DEFAULTS = {
  email: '',
  password: '',
  message: "Hi {firstName}, I came across your profile and I'd like to connect.",
  dailyLimit: null,
  limitBreak: 70,
  minDelay: 30,
  maxDelay: 90,
};

$('version').textContent = `v${chrome.runtime.getManifest().version}`;

function showExample() {
  $('example').textContent = $('message').value
    .replace(/\{firstName\}/gi, 'Alex').replace(/\{name\}/gi, 'Alex Morgan');
}

function checkDelays() {
  const wrong = Number($('maxDelay').value) < Number($('minDelay').value);
  $('maxDelay').setCustomValidity(wrong ? 'The longest wait must be at least the shortest wait.' : '');
}

async function fill() {
  const { settings } = await chrome.storage.local.get('settings');
  const values = { ...DEFAULTS, ...settings };
  for (const key of [...TEXT, ...NUMBERS]) $(key).value = values[key];
  showExample();
}

$('form').addEventListener('input', () => {
  $('saved').textContent = '';
  checkDelays();
  showExample();
});

$('reveal').addEventListener('click', () => {
  const reveal = $('password').type === 'password';
  $('password').type = reveal ? 'text' : 'password';
  $('reveal').textContent = reveal ? 'Hide' : 'Show';
  $('reveal').setAttribute('aria-pressed', String(reveal));
});

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const settings = {};
  for (const key of TEXT) settings[key] = $(key).value;
  settings.email = settings.email.trim();
  settings.message = settings.message.trim();
  for (const key of NUMBERS) settings[key] = Number($(key).value);
  settings.dailyLimit ||= null; // empty means no limit
  if (!settings.message) {
    $('saved').textContent = 'Write a message first.';
    return;
  }
  await chrome.storage.local.set({ settings });
  $('saved').textContent = 'Saved';
});

fill();
