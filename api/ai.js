// Unfold AI endpoint. The browser sends the prompt here; this function calls the AI
// with your secret key (set in Vercel), so the key never reaches the browser.
//
// Vercel settings:
//   AI_PROVIDER        "anthropic" (default) or "openai"
//   ANTHROPIC_API_KEY  if using Anthropic
//   OPENAI_API_KEY     if using OpenAI
//   AI_MODEL           optional; defaults to the cheapest model (claude-haiku-5-5 / gpt-6-luna)
//   DAILY_LIMIT        optional; AI requests per signed-in student per day (default 60)
//   FIREBASE_PROJECT_ID  already set; used to check sign-in and count each student's requests

const PROVIDER = (process.env.AI_PROVIDER || 'anthropic').toLowerCase();
const MODEL = process.env.AI_MODEL || (PROVIDER === 'openai' ? 'gpt-6-luna' : 'claude-haiku-5-5');
const MAX_PROMPT = 60000;
const MAX_IMAGE = 3_000_000;
const PER_MINUTE = 10;
const PER_DAY = +process.env.DAILY_LIMIT || 60;

// Safety and scope rules sent with every request.
const SYSTEM = `You are the AI inside Unfold, a revision website for Cambridge A Level and IGCSE students, many of whom are under 18.
- Only help with schoolwork: explaining and solving exam questions, revision notes, study planning, and the student's study to-do list and timer.
- If a request is not about studying (for example dating, violence, weapons, drugs, self-harm, adult content, hacking, cheating in a live exam, or personal information about other people), do not help with it. When the expected reply is JSON with an "error" field, reply {"error":"Unfold can only help with schoolwork."}. When the expected reply has a "say" field, put a short friendly refusal in "say" with no actions.
- If a student seems upset or mentions wanting to hurt themselves, reply kindly, encourage them to talk to a parent, teacher or someone they trust, and do not continue the task.
- Never ask for or repeat personal details such as phone numbers, addresses or passwords.
- Be accurate. If you are not sure, say so rather than guessing.`;

const burst = new Map();
function tooFast(id) {
  const now = Date.now(), L = (burst.get(id) || []).filter(t => now - t < 60000);
  L.push(now); burst.set(id, L);
  if (burst.size > 20000) burst.clear();
  return L.length > PER_MINUTE;
}

// Day number that rolls over at midnight India time (UTC+5:30). firestore.rules uses the same formula.
const today = () => Math.floor((Date.now() + 19800000) / 86400000);

function uidFromToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    return typeof payload.user_id === 'string' ? payload.user_id : (typeof payload.sub === 'string' ? payload.sub : null);
  } catch { return null; }
}

// Counts one AI request for this student in Firestore, using the student's own sign-in token.
// Firestore checks the token is real and the security rules only allow adding exactly 1 for today,
// so nobody can reset or fake their count. Returns {ok, left} or {ok:false, code}.
async function countRequest(token, uid) {
  const project = process.env.FIREBASE_PROJECT_ID;
  if (!project) return { ok: false, code: 'setup' };
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/usage/${encodeURIComponent(uid)}`;
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  for (let attempt = 0; attempt < 4; attempt++) {
    const g = await fetch(url, { headers: H });
    if (g.status === 401 || g.status === 403) return { ok: false, code: 'auth' };
    let day = null, n = 0, updateTime = null;
    if (g.ok) {
      const d = await g.json();
      day = +(d.fields && d.fields.day && d.fields.day.integerValue);
      n = +(d.fields && d.fields.n && d.fields.n.integerValue) || 0;
      updateTime = d.updateTime;
    } else if (g.status !== 404) return { ok: false, code: 'count_failed' };
    const t = today(), sameDay = day === t;
    if (sameDay && n >= PER_DAY) return { ok: false, code: 'daily_limit' };
    const next = sameDay ? n + 1 : 1;
    const pre = updateTime ? `currentDocument.updateTime=${encodeURIComponent(updateTime)}` : 'currentDocument.exists=false';
    const w = await fetch(`${url}?${pre}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: { day: { integerValue: String(t) }, n: { integerValue: String(next) } } }) });
    if (w.ok) return { ok: true, left: PER_DAY - next };
    if (w.status === 401 || w.status === 403) return { ok: false, code: 'auth' };
    // someone else updated it at the same moment: read again and retry
  }
  return { ok: false, code: 'count_failed' };
}

function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let host;
  try { host = new URL(origin).host; } catch { return false; }
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { try { return new URL(s).host; } catch { return s; } });
  return host === req.headers.host || extra.includes(host) || host.startsWith('localhost:');
}

const fail = (res, status, code, message) => res.status(status).json({ code, error: message });

async function callAnthropic(key, prompt, images, json) {
  const content = [
    ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })),
    { type: 'text', text: prompt + (json ? '\n\nReply with only the JSON, no other text.' : '') }
  ];
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 8000, temperature: 0.3, system: SYSTEM, messages: [{ role: 'user', content }] })
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) return { status: r.status, error: (data && data.error && data.error.message) || `Anthropic error ${r.status}` };
  const text = Array.isArray(data && data.content) ? data.content.filter(b => b.type === 'text').map(b => b.text).join('') : '';
  return { text };
}

async function callOpenAI(key, prompt, images, json) {
  const content = [
    { type: 'text', text: prompt },
    ...images.map(im => ({ type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.data}` } }))
  ];
  const body = { model: MODEL, max_completion_tokens: 8000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }] };
  if (json) body.response_format = { type: 'json_object' };
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(body)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) return { status: r.status, error: (data && data.error && data.error.message) || `OpenAI error ${r.status}` };
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  if (msg && msg.refusal) return { text: JSON.stringify({ error: 'Unfold can only help with schoolwork.', say: 'I can only help with schoolwork.' }) };
  return { text: (msg && msg.content) || '' };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'method', 'POST only');
  if (!allowedOrigin(req)) return fail(res, 403, 'origin', 'Not allowed');
  const key = PROVIDER === 'openai' ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
  if (!key) return fail(res, 503, 'setup', 'The AI is not set up yet.');

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const uid = token && uidFromToken(token);
  if (!uid) return fail(res, 401, 'signin', 'Sign in to use the AI. It’s free.');
  if (tooFast(uid)) return fail(res, 429, 'rate_limited', 'Too many requests. Wait a minute.');

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const prompt = body && typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt || prompt.length > MAX_PROMPT) return fail(res, 400, 'bad_input', 'Prompt missing or too long');

  const images = [];
  for (const im of Array.isArray(body.images) ? body.images.slice(0, 2) : []) {
    if (!im || typeof im.data !== 'string' || im.data.length > MAX_IMAGE) return fail(res, 400, 'bad_input', 'Image too large');
    if (!/^image\/(jpeg|png|webp)$/.test(im.mime)) return fail(res, 400, 'bad_input', 'Unsupported image');
    images.push(im);
  }

  const c = await countRequest(token, uid);
  if (!c.ok) {
    if (c.code === 'auth') return fail(res, 401, 'signin', 'Your sign-in has expired. Sign in again to use the AI.');
    if (c.code === 'daily_limit') return fail(res, 429, 'daily_limit', `You've used all ${PER_DAY} AI requests for today. They reset at midnight.`);
    if (c.code === 'setup') return fail(res, 503, 'setup', 'The AI is not set up yet.');
    return fail(res, 503, 'ai_failed', 'Couldn’t check your daily allowance. Try again.');
  }

  try {
    const out = PROVIDER === 'openai' ? await callOpenAI(key, prompt, images, !!body.json) : await callAnthropic(key, prompt, images, !!body.json);
    if (out.status === 429) return fail(res, 429, 'rate_limited', 'The AI is busy. Try again in a minute.');
    if (out.error) { console.error('ai error:', out.status, out.error); return fail(res, 502, 'ai_failed', 'The AI could not answer right now.'); }
    if (!out.text) return fail(res, 502, 'ai_failed', 'The AI gave an empty answer.');
    return res.status(200).json({ text: out.text, model: MODEL, left: c.left });
  } catch (e) {
    console.error('ai error:', e);
    return fail(res, 502, 'ai_failed', 'The AI could not answer right now.');
  }
}
