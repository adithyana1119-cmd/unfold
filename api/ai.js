// Unfold AI endpoint: the browser sends the prompt here, this function calls Gemini
// with your secret key (GEMINI_API_KEY in Vercel), so the key never reaches the browser.

const MODELS = [process.env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-2.5-flash'].filter(Boolean);
const MAX_PROMPT = 60000;          // characters
const MAX_IMAGE = 3_000_000;       // base64 characters (~2.2 MB)
const PER_MINUTE = 12;             // requests per visitor per minute (best effort)

const hits = new Map();
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > PER_MINUTE;
}

function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin requests from some browsers omit it
  let host;
  try { host = new URL(origin).host; } catch { return false; }
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { try { return new URL(s).host; } catch { return s; } });
  return host === req.headers.host || extra.includes(host) || host.startsWith('localhost:');
}

const fail = (res, status, code, message) => res.status(status).json({ code, error: message });

export default async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'method', 'POST only');
  if (!allowedOrigin(req)) return fail(res, 403, 'origin', 'Not allowed');
  const key = process.env.GEMINI_API_KEY;
  if (!key) return fail(res, 500, 'setup', 'GEMINI_API_KEY is not set in Vercel');

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return fail(res, 429, 'rate_limited', 'Too many requests. Wait a minute.');

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const prompt = body && typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt || prompt.length > MAX_PROMPT) return fail(res, 400, 'bad_input', 'Prompt missing or too long');

  const parts = [{ text: prompt }];
  for (const im of Array.isArray(body.images) ? body.images.slice(0, 2) : []) {
    if (!im || typeof im.data !== 'string' || im.data.length > MAX_IMAGE) return fail(res, 400, 'bad_input', 'Image too large');
    if (!/^image\/(jpeg|png|webp)$/.test(im.mime)) return fail(res, 400, 'bad_input', 'Unsupported image');
    parts.push({ inline_data: { mime_type: im.mime, data: im.data } });
  }

  const generationConfig = { temperature: 0.3, maxOutputTokens: 16384 };
  if (body.json) generationConfig.responseMimeType = 'application/json';

  let lastErr = 'No model available';
  for (const model of MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig })
      });
      if (r.status === 404) { lastErr = `Model ${model} not found`; continue; }
      if (r.status === 429) return fail(res, 429, 'rate_limited', 'The free AI limit was reached. Try again in a minute.');
      const data = await r.json().catch(() => null);
      if (!r.ok) { lastErr = (data && data.error && data.error.message) || `Gemini error ${r.status}`; if (r.status >= 500) continue; break; }
      const cand = data && data.candidates && data.candidates[0];
      const text = cand && cand.content && Array.isArray(cand.content.parts)
        ? cand.content.parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('') : '';
      if (!text) { lastErr = cand && cand.finishReason ? `No answer (${cand.finishReason})` : 'Empty answer'; break; }
      return res.status(200).json({ text, model });
    } catch (e) {
      lastErr = String(e && e.message || e);
    }
  }
  console.error('ai error:', lastErr);
  return fail(res, 502, 'ai_failed', 'The AI could not answer right now.');
}
