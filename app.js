/* Verbatim — live lecture transcription and notes.
   Everything runs in the browser. API keys stay on this device and are only
   sent to the provider they belong to (OpenAI / ElevenLabs / Anthropic). */
'use strict';

/* ---------------- settings ---------------- */
const DEFAULTS = {
  anthropicKey: '', openaiKey: '', elevenKey: '',
  engine: 'openai',             // 'openai' (gpt-transcribe) | 'elevenlabs' (scribe_v2)
  liveModel: 'claude-haiku-5-5',
  finalModel: 'claude-sonnet-5-5',
  languages: 'en, ar',
  keywords: '',
  context: '',
  chunkSec: 20,
  notesEverySec: 150,
};
const Settings = {
  get() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('vb.settings') || '{}') }; } catch { return { ...DEFAULTS }; } },
  set(s) { localStorage.setItem('vb.settings', JSON.stringify(s)); },
};
const hasKeys = s => !!(s.anthropicKey && (s.engine === 'openai' ? s.openaiKey : s.elevenKey));

/* ---------------- tiny IndexedDB wrapper ---------------- */
const DB = (() => {
  let dbp;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('verbatim', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('sessions', { keyPath: 'id' });
        d.createObjectStore('chunks', { keyPath: ['sid', 'idx'] });   // wav chunks waiting for transcription
        d.createObjectStore('audio', { keyPath: ['sid', 'i'] });      // compressed full recording, in parts
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      Promise.resolve(fn(s)).then(v => { out = v; });
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
    });
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    put: (store, v) => tx(store, 'readwrite', s => { s.put(v); }),
    get: (store, k) => tx(store, 'readonly', s => req(s.get(k))),
    del: (store, k) => tx(store, 'readwrite', s => { s.delete(k); }),
    all: (store) => tx(store, 'readonly', s => req(s.getAll())),
    range: (store, sid) => tx(store, 'readonly', s => req(s.getAll(IDBKeyRange.bound([sid, 0], [sid, Infinity])))),
    delRange: (store, sid) => tx(store, 'readwrite', s => { s.delete(IDBKeyRange.bound([sid, 0], [sid, Infinity])); }),
  };
})();

/* ---------------- helpers ---------------- */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtClock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return [h, m, x].map(v => String(v).padStart(2, '0')).join(':'); };
const fmtDur = s => { s = Math.floor(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`; };
const fmtDate = t => new Date(t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const AR_RUN = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+(?:[\s،؛؟.,:!-]*[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+)*/g;
const AR_TEST = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const wrapArabic = html => html.replace(AR_RUN, m => `<span class="ar" dir="rtl">${m}</span>`);
const words = s => (s.match(/\S+/g) || []).length;

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
const ICON = {
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  back: '<svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2 2 10l8 8"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>',
  flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22V4m0 0h13l-2 4 2 4H4"/></svg>',
  send: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>',
};

/* ---------------- markdown (small, safe) ---------------- */
function inline(s) {
  let h = esc(s);
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>')
       .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
       .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  return wrapArabic(h);
}
function renderMarkdown(md) {
  const lines = (md || '').replace(/\r/g, '').split('\n');
  let out = '', list = [];   // stack of indent levels
  const closeLists = (to = -1) => { while (list.length && list[list.length - 1] > to) { out += '</li></ul>'; list.pop(); } };
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (/^\s*:::arabic\s*$/.test(line)) {        // Arabic block: arabic line(s), then English line(s)
      closeLists();
      const body = []; i++;
      while (i < lines.length && !/^\s*:::\s*$/.test(lines[i])) body.push(lines[i++]);
      const ar = body.filter(l => AR_TEST.test(l));
      const en = body.filter(l => l.trim() && !ar.includes(l));
      out += `<div class="acard"><div class="qar">${esc(ar.join(' '))}</div>${en.length ? `<div class="qen">${inline(en.join(' '))}</div>` : ''}</div>`;
      continue;
    }
    const q = line.match(/^\s*\{\{quran\s+(\d{1,3}):(\d{1,3})(?:\s*-\s*(\d{1,3}))?\s*\}\}\s*$/i);
    if (q) { closeLists(); out += `<div class="qcard" data-s="${q[1]}" data-a="${q[2]}" data-b="${q[3] || q[2]}"><div class="qloading">Loading verified Qur’an text…</div></div>`; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) { closeLists(); out += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`; continue; }
    const li = line.match(/^(\s*)[-*•]\s+(.*)$/);
    if (li) {
      const ind = li[1].replace(/\t/g, '  ').length;
      if (!list.length || ind > list[list.length - 1]) { out += '<ul><li>'; list.push(ind); }
      else { closeLists(ind); out += '</li><li>'; }
      out += inline(li[2]);
      continue;
    }
    if (!line.trim()) { closeLists(); continue; }
    closeLists();
    if (/^\s*⚑/.test(line)) out += `<div class="flag">${inline(line.trim())}</div>`;
    else if (/^\s*⚠/.test(line)) out += `<div class="warn">${inline(line.trim())}</div>`;
    else out += `<p>${inline(line)}</p>`;
  }
  closeLists();
  return out;
}

/* ---------------- verified Qur'an text ---------------- */
const Quran = {
  cache: (() => { try { return JSON.parse(localStorage.getItem('vb.quran') || '{}'); } catch { return {}; } })(),
  async ayah(s, a) {
    const k = `${s}:${a}`;
    if (this.cache[k]) return this.cache[k];
    const r = await fetch(`https://api.alquran.cloud/v1/ayah/${k}/editions/quran-uthmani,en.sahih`);
    if (!r.ok) throw new Error('quran ' + r.status);
    const j = await r.json();
    if (j.code !== 200 || !Array.isArray(j.data)) throw new Error('quran bad response');
    let ar = j.data[0].text;
    // The API prefixes ayah 1 of most surahs with the Basmala; it isn't part of the ayah itself.
    if (j.data[0].numberInSurah === 1 && s !== 1 && s !== 9 && ar.startsWith('بِسْمِ')) ar = ar.split(/\s+/).slice(4).join(' ');
    const v = { ar, en: j.data[1].text, surah: j.data[0].surah.englishName };
    this.cache[k] = v;
    try { localStorage.setItem('vb.quran', JSON.stringify(this.cache)); } catch {}
    return v;
  },
  async range(s, a, b) {
    s = +s; a = +a; b = Math.min(+b, a + 9);
    const out = [];
    for (let x = a; x <= b; x++) out.push(await this.ayah(s, x));
    return out;
  },
  label: (s, a, b) => `${s}:${a}${b !== a ? '–' + b : ''}`,
  async fill(root) {
    for (const el of root.querySelectorAll('.qcard[data-s]:not([data-done])')) {
      el.dataset.done = '1';
      const s = +el.dataset.s, a = +el.dataset.a, b = +el.dataset.b;
      try {
        const ayat = await this.range(s, a, b);
        el.innerHTML = `<div class="qar">${esc(ayat.map(x => x.ar).join(' ۝ '))}</div>
          <div class="qen">“${esc(ayat.map(x => x.en).join(' '))}”</div>
          <div class="qref">✓ Qur’an ${this.label(s, a, b)} · ${esc(ayat[0].surah)} · verified text, Saheeh International</div>`;
      } catch {
        el.dataset.done = '';
        el.innerHTML = `<div class="qref bad">Qur’an ${this.label(s, a, b)} · couldn’t load the verified text (offline?). <a href="https://quran.com/${s}/${a}" target="_blank" rel="noopener">Open on quran.com</a></div>`;
      }
    }
  },
  async expand(md) {   // for export: replace placeholders with verified text
    const re = /^\s*\{\{quran\s+(\d{1,3}):(\d{1,3})(?:\s*-\s*(\d{1,3}))?\s*\}\}\s*$/gim;
    const parts = []; let last = 0, m;
    while ((m = re.exec(md))) {
      parts.push(md.slice(last, m.index));
      const s = +m[1], a = +m[2], b = +(m[3] || m[2]);
      try {
        const ayat = await this.range(s, a, b);
        parts.push(`> ${ayat.map(x => x.ar).join(' ۝ ')}\n>\n> “${ayat.map(x => x.en).join(' ')}”\n> — Qur’an ${this.label(s, a, b)} (${ayat[0].surah}), Saheeh International`);
      } catch { parts.push(`> Qur’an ${this.label(s, a, b)} (text not loaded)`); }
      last = m.index + m[0].length;
    }
    parts.push(md.slice(last));
    return parts.join('').replace(/^\s*:::arabic\s*$/gm, '').replace(/^\s*:::\s*$/gm, '');
  },
};

/* ---------------- APIs ---------------- */
class ApiError extends Error { constructor(msg, status, fatal) { super(msg); this.status = status; this.fatal = fatal; } }

async function claude(model, system, messages, maxTokens = 4000) {
  const s = Settings.get();
  if (!s.anthropicKey) throw new ApiError('Add your Anthropic API key in Settings.', 0, true);
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': s.anthropicKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
  });
  if (!r.ok) {
    let msg = `Claude error ${r.status}`;
    try { const j = await r.json(); msg = j.error?.message || msg; } catch {}
    throw new ApiError(msg, r.status, r.status === 401 || r.status === 403 || r.status === 400);
  }
  const j = await r.json();
  return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

async function transcribeChunk(blob, prevText) {
  const s = Settings.get();
  const langs = s.languages.split(/[,\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
  const keywords = s.keywords.split(/\n|,/).map(x => x.trim()).filter(Boolean).slice(0, 100);
  let r;
  if (s.engine === 'elevenlabs') {
    if (!s.elevenKey) throw new ApiError('Add your ElevenLabs API key in Settings.', 0, true);
    const f = new FormData();
    f.append('file', blob, 'chunk.wav');
    f.append('model_id', 'scribe_v2');
    f.append('tag_audio_events', 'false');
    r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': s.elevenKey }, body: f });
  } else {
    if (!s.openaiKey) throw new ApiError('Add your OpenAI API key in Settings.', 0, true);
    const f = new FormData();
    f.append('file', blob, 'chunk.wav');
    f.append('model', 'gpt-transcribe');
    const ctx = [
      'A live lecture or talk recorded on a phone. It may mix English with Arabic (Qur’an recitation, hadith, Islamic terms); write Arabic speech in Arabic script.',
      s.context && `About this speaker/course: ${s.context}`,
      prevText && `Previous words: …${prevText.slice(-400)}`,
    ].filter(Boolean).join('\n');
    f.append('prompt', ctx.slice(0, 1500));
    for (const l of langs) f.append('languages[]', l);
    for (const k of keywords) if (!/[<>\r\n]/.test(k)) f.append('keywords[]', k);
    r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${s.openaiKey}` }, body: f });
  }
  if (!r.ok) {
    let msg = `Transcription error ${r.status}`;
    try { const j = await r.json(); msg = j.error?.message || j.detail?.message || (typeof j.detail === 'string' ? j.detail : msg); } catch {}
    throw new ApiError(msg, r.status, r.status === 401 || r.status === 403 || r.status === 400 || r.status === 422);
  }
  const j = await r.json();
  return (j.text || '').trim();
}

/* ---------------- prompts ---------------- */
const ARABIC_RULES = `Arabic and Islamic content:
- Qur'an: when the speaker recites or quotes a verse and you can identify it with confidence, put a line containing ONLY {{quran S:A}} (or {{quran S:A-B}} for consecutive verses), e.g. {{quran 94:6}}. Never type Qur'an text yourself; the app inserts the verified Arabic and translation. If you can't identify the verse with confidence, write a line starting "⚠ Possible Qur'an quote:" with the English gist.
- Other Arabic the speaker actually says (hadith, du'a, phrases), when it is in the transcript, goes in a block:
:::arabic
<the Arabic, in Arabic script, cleaned up>
<English translation>
:::
After a hadith block add the line "Hadith, as quoted by the speaker."
- Islamic terms: first use gets the Arabic script and meaning, e.g. **sabr** (صبر, patience). Don't add Arabic the speaker didn't say.`;

const LIVE_SYSTEM = `You keep live notes for a lecture or talk that is being transcribed as it happens. You get the current notes and the newest transcript section. Return the COMPLETE updated notes in Markdown and nothing else.
- Organize by topic with ## headings and short, clear bullets. Keep what's already in the notes; edit it only if the new section corrects or extends it.
- The transcript is machine-made. Fix obvious mistakes (especially Arabic words, names, technical terms) from context. Never invent content.
- "[MARK]" in the transcript means the listener tapped to mark that moment as important: capture what was being said there as a line starting with "⚑ ".
- Also start a line with "⚑ " for anything the speaker flags as important: exams, assignments, deadlines, "remember this".
- Use **bold** for key terms. No preamble, no closing remarks, no title line.
${ARABIC_RULES}`;

const FINAL_SYSTEM = `You write the final notes for a lecture or talk from its complete transcript. Output Markdown only.
Structure:
# <short, specific title>
## Summary
2-4 sentences.
## <topic sections, in the order they were taught>
Clear bullets, nested where it helps; **bold** key terms; definitions and examples the speaker gave.
## Flagged
Everything the speaker marked as important (exams, deadlines, "remember this") and every "[MARK]" moment, each line starting with "⚑ ". Omit this section if there is nothing.
## Key takeaways
3-6 bullets.
The transcript is machine-made: fix obvious errors from context, never invent content, and keep the speaker's meaning.
${ARABIC_RULES}`;

const ASK_SYSTEM = `You answer questions about one lecture or talk, using its transcript and notes. Ground answers in what was said; say clearly when the lecture didn't cover something, then you may add brief general knowledge labelled as such. Be concise. Plain Markdown. For Qur'an verses use the {{quran S:A}} placeholder on its own line instead of typing the verse.`;

/* ---------------- audio capture ---------------- */
const TARGET_SR = 16000;

function encodeWav(int16) {
  const buf = new ArrayBuffer(44 + int16.length * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + int16.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, TARGET_SR, true); v.setUint32(28, TARGET_SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, int16.length * 2, true);
  new Int16Array(buf, 44).set(int16);
  return new Blob([buf], { type: 'audio/wav' });
}

class Recorder {
  constructor({ ctx, chunkSec, onChunk, onAudioPart }) {
    this.ctx = ctx; this.chunkSec = chunkSec; this.onChunk = onChunk; this.onAudioPart = onAudioPart;
    this.pending = []; this.pendingLen = 0; this.paused = false; this.idx = 0; this.partIdx = 0;
    this.elapsed = 0; this.lastTick = 0; this.chunkStart = 0;
  }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
    });
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.ratio = this.ctx.sampleRate / TARGET_SR;
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 1024;
    this.src.connect(this.analyser);
    const mute = this.ctx.createGain(); mute.gain.value = 0; mute.connect(this.ctx.destination);
    try {
      await this.ctx.audioWorklet.addModule('recorder-worklet.js');
      this.node = new AudioWorkletNode(this.ctx, 'recorder-processor');
      this.node.port.onmessage = e => this.push(e.data);
    } catch {
      this.node = this.ctx.createScriptProcessor(4096, 1, 1);
      this.node.onaudioprocess = e => this.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    }
    this.src.connect(this.node); this.node.connect(mute);

    // Compressed copy of the whole recording, saved in parts as we go.
    if (window.MediaRecorder) {
      const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported?.(t));
      try {
        this.mr = new MediaRecorder(this.stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
        this.mime = this.mr.mimeType || mime || 'audio/mp4';
        this.mr.ondataavailable = e => { if (e.data && e.data.size) this.onAudioPart(this.partIdx++, e.data, this.mime); };
        this.mr.start(15000);
      } catch { this.mr = null; }
    }
    this.lastTick = performance.now();
    this.timer = setInterval(() => this.tick(), 500);
    this.stream.getAudioTracks()[0].onended = () => this.onEnded?.();
  }
  push(f32) {
    if (this.paused) return;
    // downsample by averaging to 16 kHz mono int16
    const n = Math.floor(f32.length / this.ratio), out = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * this.ratio), b = Math.min(f32.length, Math.floor((i + 1) * this.ratio));
      let sum = 0; for (let j = a; j < b; j++) sum += f32[j];
      const x = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
      out[i] = x < 0 ? x * 0x8000 : x * 0x7fff;
    }
    this.pending.push(out); this.pendingLen += n;
  }
  tick() {
    const now = performance.now();
    if (!this.paused) this.elapsed += (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (this.ctx && this.ctx.state !== 'running' && !this.paused) this.ctx.resume().catch(() => {});
    if (this.pendingLen >= this.chunkSec * TARGET_SR) this.cut(false);
  }
  // Cut a chunk at the quietest moment in its last 3 seconds so words aren't split.
  cut(final) {
    if (!this.pendingLen) return;
    const all = new Int16Array(this.pendingLen); let o = 0;
    for (const p of this.pending) { all.set(p, o); o += p.length; }
    let at = all.length;
    if (!final) {
      const win = TARGET_SR / 10, lo = Math.max(0, all.length - 3 * TARGET_SR);
      let best = Infinity;
      for (let s = lo; s + win <= all.length; s += win / 2) {
        let e = 0; for (let i = s; i < s + win; i += 4) e += Math.abs(all[i]);
        if (e < best) { best = e; at = s + win / 2; }
      }
    }
    const chunk = all.slice(0, at), rest = all.slice(at);
    this.pending = rest.length ? [rest] : []; this.pendingLen = rest.length;
    if (chunk.length < TARGET_SR * 0.6) return;       // ignore tiny tail
    const start = this.chunkStart; this.chunkStart += chunk.length / TARGET_SR;
    this.onChunk({ idx: this.idx++, start, dur: chunk.length / TARGET_SR, blob: encodeWav(chunk) });
  }
  setPaused(p) {
    this.paused = p;
    if (this.mr) { try { p ? this.mr.pause() : this.mr.resume(); } catch {} }
    if (p) this.cut(true);
  }
  level() {
    if (!this.analyser) return new Uint8Array(0);
    const d = new Uint8Array(this.analyser.fftSize); this.analyser.getByteTimeDomainData(d); return d;
  }
  async stop() {
    clearInterval(this.timer);
    this.cut(true);
    if (this.mr && this.mr.state !== 'inactive') {
      await new Promise(res => { this.mr.onstop = res; try { this.mr.stop(); } catch { res(); } });
    }
    this.stream?.getTracks().forEach(t => t.stop());
    try { await this.ctx?.close(); } catch {}
  }
}

/* ---------------- a recording session (transcribe queue + live notes) ---------------- */
class Session {
  constructor(data) {
    this.d = data;
    this.listeners = new Set();
    this.queue = []; this.busy = false; this.notesBusy = false;
    this.wordsAtLastNotes = 0; this.lastNotesAt = Date.now(); this.netState = 'ok'; this.queued = 0;
  }
  static async create() {
    const d = {
      id: uid(), created: Date.now(), title: '', status: 'recording', duration: 0,
      chunks: [], marks: [], liveNotes: '', finalNotes: '', notesUpdated: 0, qa: [], audioMime: '', error: '',
    };
    await DB.put('sessions', d);
    return new Session(d);
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what) { this.listeners.forEach(f => f(what)); }
  save() { return DB.put('sessions', this.d); }
  transcriptText(withMarks = true) {
    const parts = [];
    const sorted = [...this.d.chunks].sort((a, b) => a.idx - b.idx);
    for (const c of sorted) {
      if (c.gapBefore) parts.push('[recording paused]');
      let t = c.text || (c.status === 'failed' ? '[audio here could not be transcribed]' : '');
      if (withMarks) {
        const ms = this.d.marks.filter(m => m >= c.start && m < c.start + c.dur);
        if (ms.length && t) t += ' [MARK]';
      }
      if (t) parts.push(t);
    }
    return parts.join('\n\n');
  }
  async addChunk({ idx, start, dur, blob }, gapBefore) {
    await DB.put('chunks', { sid: this.d.id, idx, blob });
    this.d.chunks.push({ idx, start, dur, text: '', status: 'pending', gapBefore: !!gapBefore });
    await this.save();
    this.queue.push(idx); this.queued = this.queue.length;
    this.emit('chunks');
    this.pump();
  }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const idx = this.queue[0];
      const c = this.d.chunks.find(x => x.idx === idx);
      const rec = await DB.get('chunks', [this.d.id, idx]);
      if (!rec) { this.queue.shift(); continue; }
      const prev = this.d.chunks.filter(x => x.idx < idx && x.text).sort((a, b) => b.idx - a.idx)[0];
      let tries = 0;
      for (;;) {
        try {
          c.text = await transcribeChunk(rec.blob, prev?.text || '');
          c.status = 'done';
          this.netState = 'ok';
          break;
        } catch (e) {
          tries++;
          if (e.fatal) { c.status = 'failed'; this.d.error = e.message; this.netState = 'error'; this.emit('error'); break; }
          this.netState = navigator.onLine ? 'retry' : 'offline';
          this.emit('net');
          await sleep(Math.min(30000, 3000 * tries));   // keep retrying; audio is safe on the phone
          if (tries > 40 && this.d.status !== 'recording') { c.status = 'failed'; break; }
        }
      }
      if (c.status === 'done') await DB.del('chunks', [this.d.id, idx]);
      this.queue.shift(); this.queued = this.queue.length;
      await this.save();
      this.emit('transcript');
      this.maybeNotes();
    }
    this.busy = false;
    this.emit('idle');
  }
  maybeNotes(force) {
    if (this.notesBusy || this.d.status !== 'recording') return;
    const s = Settings.get();
    const w = words(this.transcriptText(false));
    const newW = w - this.wordsAtLastNotes;
    const due = force || newW >= 320 || (newW >= 40 && Date.now() - this.lastNotesAt > s.notesEverySec * 1000) || (!this.d.liveNotes && newW >= 120);
    if (due) this.updateLiveNotes();
  }
  async updateLiveNotes() {
    this.notesBusy = true; this.emit('notes-busy');
    const full = this.transcriptText();
    const wNow = words(this.transcriptText(false));
    // send the part of the transcript after the last notes update (plus a little overlap)
    const sentChars = this.d.liveNotesChars || 0;
    const newPart = full.slice(Math.max(0, sentChars - 300));
    try {
      const notes = await claude(Settings.get().liveModel, LIVE_SYSTEM, [{
        role: 'user',
        content: `CURRENT NOTES:\n${this.d.liveNotes || '(none yet)'}\n\nNEWEST TRANSCRIPT SECTION:\n${newPart}`,
      }], 6000);
      if (notes) {
        this.d.liveNotes = notes; this.d.notesUpdated = Date.now(); this.d.liveNotesChars = full.length;
        this.wordsAtLastNotes = wNow; this.lastNotesAt = Date.now();
        await this.save(); this.emit('notes');
      }
    } catch (e) {
      if (e.fatal) { this.d.error = e.message; this.emit('error'); }
      this.lastNotesAt = Date.now();
    }
    this.notesBusy = false; this.emit('notes-idle');
  }
  async finish(onProgress) {
    this.d.status = 'processing'; await this.save(); this.emit('status');
    // wait for the transcription queue to drain
    const total = this.d.chunks.length || 1;
    while (this.queue.length || this.busy) {
      onProgress?.(this.netState === 'offline' || this.netState === 'retry'
        ? `Waiting for a connection to finish the transcript (${this.queue.length} part${this.queue.length === 1 ? '' : 's'} left)…`
        : 'Finishing the transcript…', (total - this.queue.length) / total * 0.6);
      await sleep(700);
    }
    await this.writeFinalNotes(onProgress);
  }
  async writeFinalNotes(onProgress) {
    const text = this.transcriptText();
    if (!text.trim()) {
      this.d.status = 'done'; this.d.finalNotes = ''; this.d.error = this.d.error || 'No speech was transcribed.';
      await this.save(); this.emit('status'); return;
    }
    this.d.status = 'processing'; await this.save();
    onProgress?.('Writing final notes from the full transcript…', 0.7);
    try {
      const md = await claude(Settings.get().finalModel, FINAL_SYSTEM, [{ role: 'user', content: `FULL TRANSCRIPT (${fmtDur(this.d.duration)}):\n\n${text}` }], 12000);
      this.d.finalNotes = md;
      const t = md.match(/^#\s+(.+)$/m); if (t) this.d.title = t[1].trim();
      this.d.status = 'done'; this.d.error = '';
    } catch (e) {
      this.d.status = 'error'; this.d.error = e.message;
    }
    await this.save(); this.emit('status');
    onProgress?.('Done', 1);
  }
}

/* ---------------- app state & router ---------------- */
const App = { session: null, recorder: null, view: null, cleanup: [] };

function go(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
window.addEventListener('hashchange', route);

function route() {
  App.cleanup.forEach(f => { try { f(); } catch {} }); App.cleanup = [];
  const h = location.hash || '#/';
  if (App.session && App.session.d.status === 'recording' && h !== '#/record') { location.hash = '#/record'; return; }
  if (h === '#/settings') return viewSettings();
  if (h === '#/record') return App.session ? viewRecord() : go('#/');
  const m = h.match(/^#\/l\/(.+)$/);
  if (m) return viewLecture(m[1]);
  return viewHome();
}
const mount = html => { $('#app').innerHTML = html; window.scrollTo(0, 0); };

/* ---------------- home ---------------- */
async function viewHome() {
  const s = Settings.get();
  const list = (await DB.all('sessions')).sort((a, b) => b.created - a.created);
  const pill = d => d.status === 'done' ? '' : d.status === 'error' ? '<span class="pill err">Needs attention</span>'
    : d.status === 'recording' ? '<span class="pill live">Interrupted</span>' : '<span class="pill work">Processing</span>';
  mount(`<div class="screen">
    <div class="top"><h1>Verbatim</h1><button class="iconbtn" id="gear" aria-label="Settings">${ICON.gear}</button></div>
    <div class="scroll">
      ${hasKeys(s) ? '' : `<button class="setup" id="setup"><b>Set up first:</b> add your API keys in Settings. One for Claude (notes) and one for transcription (OpenAI or ElevenLabs). They stay on this phone.</button>`}
      ${list.length ? list.map(d => `<button class="card" data-id="${d.id}">
          <h3>${esc(d.title || 'Untitled lecture')}</h3>
          <div class="meta"><span>${fmtDate(d.created)}</span><span>·</span><span>${fmtDur(d.duration)}</span>${pill(d)}</div>
        </button>`).join('')
      : `<div class="empty"><div class="big">No lectures yet</div>Tap record when the lecture starts.<br>You’ll get a live transcript and notes as it goes.</div>`}
    </div>
    <div class="dock"><button class="recbtn" id="rec" aria-label="Start recording"><i></i></button></div>
  </div>`);
  $('#gear').onclick = () => go('#/settings');
  $('#setup')?.addEventListener('click', () => go('#/settings'));
  document.querySelectorAll('.card[data-id]').forEach(b => b.onclick = () => go('#/l/' + b.dataset.id));
  $('#rec').onclick = startRecording;
}

/* ---------------- wake lock (keeps the screen on while recording) ---------------- */
const Wake = {
  lock: null,
  async on() {
    try { if ('wakeLock' in navigator) { this.lock = await navigator.wakeLock.request('screen'); } } catch {}
  },
  async off() { try { await this.lock?.release(); } catch {} this.lock = null; },
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && App.session?.d.status === 'recording') {
    Wake.on();
    App.recorder?.ctx?.resume().catch(() => {});
  }
  if (document.visibilityState === 'hidden' && App.session?.d.status === 'recording') {
    App.hiddenAt = Date.now();
  }
});

async function startRecording() {
  const s = Settings.get();
  if (!hasKeys(s)) { toast('Add your API keys first'); return go('#/settings'); }
  if (!navigator.mediaDevices?.getUserMedia) { toast('This browser can’t record audio here. Use Safari over https.'); return; }
  // iOS only lets audio start inside the tap itself, so create it before any await.
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC(); ctx.resume().catch(() => {});
  try { await navigator.storage?.persist?.(); } catch {}
  const session = await Session.create();
  let gapNext = false;
  const rec = new Recorder({
    ctx,
    chunkSec: +s.chunkSec || 20,
    onChunk: c => { session.addChunk(c, gapNext); gapNext = false; },
    onAudioPart: (i, blob, mime) => { session.d.audioMime = mime; DB.put('audio', { sid: session.d.id, i, blob }); },
  });
  rec.onPauseGap = () => { gapNext = true; };
  try { await rec.start(); }
  catch (e) {
    await DB.del('sessions', session.d.id);
    try { ctx.close(); } catch {}
    toast(e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in Settings › Safari › Microphone.' : 'Couldn’t start the microphone: ' + e.message, 5000);
    return;
  }
  rec.onEnded = () => toast('The microphone stopped (another app may have taken it). Tap resume.', 5000);
  App.session = session; App.recorder = rec;
  Wake.on();
  go('#/record');
}

/* ---------------- record screen ---------------- */
function viewRecord() {
  const S = App.session, R = App.recorder;
  let tab = 'transcript', notesDot = false, armed = 0;
  mount(`<div class="screen">
    <div class="rechead" id="head">
      <div class="recrow"><div class="recstate"><span class="recdot"></span><span id="stateTxt">RECORDING</span></div><span class="pill" id="notesPill" hidden>Updating notes…</span></div>
      <div class="timer" id="timer">00:00:00</div>
      <canvas class="wave" id="wave"></canvas>
      <div class="netline" id="net"></div>
    </div>
    <div class="banner">Keep Verbatim open with the screen on. Locking the phone or switching apps pauses the recording.</div>
    <div class="seg"><button data-t="transcript" class="on">Transcript</button><button data-t="notes">Notes<span class="dot" id="ndot" hidden></span></button></div>
    <div class="scroll" id="body"></div>
    <div class="hint" id="hint">Tap again to stop</div>
    <div class="dock">
      <button class="sidebtn" id="pause">${ICON.pause}<span>PAUSE</span></button>
      <button class="recbtn stop" id="stop" aria-label="Stop"><i></i></button>
      <button class="sidebtn" id="mark">${ICON.flag}<span>MARK</span></button>
    </div>
  </div>`);
  const body = $('#body');
  const renderBody = () => {
    if (tab === 'transcript') {
      const chunks = [...S.d.chunks].sort((a, b) => a.idx - b.idx);
      const done = chunks.filter(c => c.text || c.gapBefore);
      if (!done.length) {
        body.innerHTML = `<div class="waiting">Listening…<br>The first lines appear about ${Settings.get().chunkSec} seconds in.</div>`;
      } else {
        body.innerHTML = `<div class="trans">${done.map((c, i) => {
          const ms = S.d.marks.filter(m => m >= c.start && m < c.start + c.dur).map(() => '<span class="mark">⚑ MARKED</span>').join('');
          return `${c.gapBefore ? '<span class="gap">— paused —</span>' : ''}${c.text ? `<p class="${i === done.length - 1 ? 'latest' : ''}">${wrapArabic(esc(c.text))}${ms}</p>` : ''}`;
        }).join('')}</div>`;
      }
      body.scrollTop = body.scrollHeight;
    } else {
      body.innerHTML = S.d.liveNotes
        ? `<div class="updated">Live notes · updated ${new Date(S.d.notesUpdated).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Final notes are written when you stop.</div><div class="notes">${renderMarkdown(S.d.liveNotes)}</div>`
        : `<div class="waiting">Notes start after a couple of minutes of speech,<br>then update every few minutes.</div>`;
      Quran.fill(body);
    }
  };
  renderBody();
  document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
    tab = b.dataset.t;
    document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
    if (tab === 'notes') { notesDot = false; $('#ndot').hidden = true; }
    renderBody();
  });
  const net = () => {
    const el = $('#net'); if (!el) return;
    const q = S.queue.length;
    if (S.netState === 'error') { el.className = 'netline bad'; el.textContent = S.d.error; }
    else if (S.netState === 'offline' || S.netState === 'retry') { el.className = 'netline bad'; el.textContent = `${S.netState === 'offline' ? 'No connection' : 'Retrying'} · ${q} part${q === 1 ? '' : 's'} saved on the phone, will catch up`; }
    else { el.className = 'netline'; el.textContent = q > 1 ? `Transcribing… ${q} parts in line` : 'Live'; }
  };
  net();
  const off = S.on(what => {
    if (what === 'transcript' && tab === 'transcript') renderBody();
    if (what === 'notes') { if (tab === 'notes') renderBody(); else { notesDot = true; $('#ndot').hidden = false; } }
    if (what === 'notes-busy') $('#notesPill').hidden = false;
    if (what === 'notes-idle') $('#notesPill').hidden = true;
    net();
  });
  App.cleanup.push(off);

  // timer + waveform
  const cv = $('#wave'), g = cv.getContext('2d');
  let raf;
  const draw = () => {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const d = R.level(), bars = Math.floor(w / 7);
    g.fillStyle = R.paused ? 'rgba(242,237,228,.25)' : 'rgba(242,237,228,.85)';
    for (let i = 0; i < bars; i++) {
      const k = Math.floor(i / bars * d.length); let v = d.length ? Math.abs(d[k] - 128) / 128 : 0;
      v = R.paused ? 0 : Math.min(1, v * 2.4);
      const bh = Math.max(3, v * h);
      g.beginPath(); g.roundRect ? g.roundRect(i * 7, (h - bh) / 2, 4, bh, 2) : g.rect(i * 7, (h - bh) / 2, 4, bh); g.fill();
    }
    $('#timer').textContent = fmtClock(R.elapsed);
    raf = requestAnimationFrame(draw);
  };
  draw();
  App.cleanup.push(() => cancelAnimationFrame(raf));

  $('#pause').onclick = () => {
    const p = !R.paused;
    R.setPaused(p);
    if (!p) R.onPauseGap?.();
    $('#head').classList.toggle('paused', p);
    $('#stateTxt').textContent = p ? 'PAUSED' : 'RECORDING';
    $('#pause').innerHTML = p ? `${ICON.play}<span>RESUME</span>` : `${ICON.pause}<span>PAUSE</span>`;
    $('#pause').classList.toggle('on', p);
  };
  $('#mark').onclick = () => {
    S.d.marks.push(R.chunkStart + R.pendingLen / TARGET_SR);
    S.save(); toast('⚑ Marked as important');
    navigator.vibrate?.(30);
  };
  $('#stop').onclick = async () => {
    const now = Date.now();
    if (now - armed > 3000) { armed = now; $('#stop').classList.add('arm'); $('#hint').classList.add('show'); setTimeout(() => { $('#stop')?.classList.remove('arm'); $('#hint')?.classList.remove('show'); }, 3000); return; }
    $('#stop').disabled = true;
    S.d.duration = R.elapsed;
    await R.stop();
    Wake.off();
    App.recorder = null;
    const id = S.d.id;
    S.d.status = 'processing'; await S.save();
    go('#/l/' + id);
    S.finish((msg, p) => { App.progress = { id, msg, p }; window.dispatchEvent(new Event('vb-progress')); }).then(() => {
      if (App.session === S) App.session = null;
      window.dispatchEvent(new Event('vb-progress'));
    });
  };
}

/* ---------------- lecture screen ---------------- */
async function viewLecture(id) {
  let d = await DB.get('sessions', id);
  if (!d) return go('#/');
  let tab = 'notes';
  const live = () => App.session && App.session.d.id === id ? App.session : null;
  mount(`<div class="screen">
    <div class="top"><button class="back" id="back">${ICON.back} Lectures</button></div>
    <div class="ltitle" id="title"></div>
    <div class="lmeta" id="meta"></div>
    <div class="seg"><button data-t="notes" class="on">Notes</button><button data-t="transcript">Transcript</button><button data-t="ask">Ask</button></div>
    <div class="scroll" id="body"></div>
    <div id="bar"></div>
  </div>`);
  $('#back').onclick = () => go('#/');
  const body = $('#body');
  const head = () => {
    $('#title').textContent = d.title || 'Untitled lecture';
    $('#meta').textContent = `${fmtDate(d.created)} · ${fmtDur(d.duration)}`;
  };
  const transcriptOf = dd => new Session(dd).transcriptText(false);
  const render = async () => {
    d = live()?.d || await DB.get('sessions', id) || d;
    head();
    $('#bar').innerHTML = '';
    if (tab === 'notes') {
      let top = '';
      const pr = App.progress && App.progress.id === id ? App.progress : null;
      if (d.status === 'processing') {
        top = `<div class="progress">${esc(pr?.msg || 'Processing…')}<div class="bar"><i style="width:${Math.round((pr?.p || .1) * 100)}%"></i></div></div>`;
      } else if (d.status === 'error' || (d.error && !d.finalNotes)) {
        top = `<div class="progress">⚠ ${esc(d.error || 'Something went wrong.')}<br><span style="color:var(--ink3);font-size:13px">Your transcript and audio are saved. Fix the issue (e.g. the API key in Settings), then try again.</span></div>`;
      } else if (d.status === 'recording' && !live()) {
        top = `<div class="progress">This recording was interrupted (the page was closed). The transcript up to that point is saved.</div>`;
      }
      const md = d.finalNotes || d.liveNotes;
      const label = !d.finalNotes && d.liveNotes ? '<div class="updated">Showing the live notes. Final notes aren’t written yet.</div>' : '';
      const canFinal = d.status !== 'processing';
      body.innerHTML = `${top}${label}${md ? `<div class="notes">${renderMarkdown(md)}</div>` : (d.status === 'processing' ? '' : '<div class="waiting">No notes yet.</div>')}
        <div class="actions">
          <button class="btn primary" id="share" ${md ? '' : 'disabled'}>Share .md</button>
          <button class="btn" id="copy" ${md ? '' : 'disabled'}>Copy notes</button>
          <button class="btn" id="regen" ${canFinal ? '' : 'disabled'}>${d.finalNotes ? 'Rewrite notes' : 'Write final notes'}</button>
          <button class="btn" id="audio">Save audio</button>
          <button class="btn danger full" id="del">Delete lecture</button>
        </div>`;
      Quran.fill(body);
      const exportMd = async () => {
        const raw = d.finalNotes || d.liveNotes;
        const hasTitle = /^#\s/m.test(raw);
        return (hasTitle ? '' : `# ${d.title || 'Lecture notes'}\n\n`) + await Quran.expand(raw) + `\n\n---\nRecorded ${fmtDate(d.created)} · ${fmtDur(d.duration)} · Verbatim\n`;
      };
      $('#share').onclick = async () => {
        const text = await exportMd();
        const name = (d.title || 'Lecture notes').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 60).trim() + '.md';
        const file = new File([text], name, { type: 'text/markdown' });
        try {
          if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: d.title || 'Lecture notes' });
          else if (navigator.share) await navigator.share({ title: d.title || 'Lecture notes', text });
          else { downloadBlob(file, name); }
        } catch (e) { if (e.name !== 'AbortError') toast('Couldn’t share: ' + e.message); }
      };
      $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(await exportMd()); toast('Notes copied'); } catch { toast('Copy failed'); } };
      $('#regen').onclick = async () => {
        const S = new Session(d);
        App.progress = { id, msg: 'Writing final notes from the full transcript…', p: .5 };
        d.status = 'processing'; await DB.put('sessions', d); render();
        await S.writeFinalNotes((msg, p) => { App.progress = { id, msg, p }; });
        App.progress = null; render();
      };
      $('#audio').onclick = async () => {
        const parts = (await DB.range('audio', id)).sort((a, b) => a.i - b.i);
        if (!parts.length) return toast('No audio saved for this lecture');
        const mime = d.audioMime || parts[0].blob.type || 'audio/mp4';
        const ext = mime.includes('webm') ? 'webm' : 'm4a';
        const blob = new Blob(parts.map(p => p.blob), { type: mime });
        const name = `${(d.title || 'Lecture').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 50).trim()}.${ext}`;
        const file = new File([blob], name, { type: mime });
        try {
          if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
          else downloadBlob(file, name);
        } catch (e) { if (e.name !== 'AbortError') downloadBlob(file, name); }
      };
      let delArm = 0;
      $('#del').onclick = async () => {
        if (Date.now() - delArm > 3000) { delArm = Date.now(); $('#del').textContent = 'Tap again to delete for good'; return; }
        await DB.del('sessions', id); await DB.delRange('chunks', id); await DB.delRange('audio', id);
        toast('Lecture deleted'); go('#/');
      };
    } else if (tab === 'transcript') {
      const sess = new Session(d);
      const chunks = [...d.chunks].sort((a, b) => a.idx - b.idx);
      const failed = chunks.filter(c => c.status !== 'done').length;
      body.innerHTML = chunks.length ? `<div class="trans">${chunks.map(c =>
        `${c.gapBefore ? '<span class="gap">— paused —</span>' : ''}${c.text ? `<p><span style="color:var(--ink3);font:12px var(--mono)">${fmtClock(c.start)}</span><br>${wrapArabic(esc(c.text))}</p>` : (c.status !== 'done' ? `<span class="gap">${fmtClock(c.start)} · not transcribed yet</span>` : '')}`).join('')}</div>
        <div class="actions">
          <button class="btn" id="copyT">Copy transcript</button>
          <button class="btn" id="retry" ${failed && !live() ? '' : 'disabled'}>Retry missing (${failed})</button>
        </div>` : '<div class="waiting">No transcript.</div>';
      $('#copyT')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(sess.transcriptText(false)); toast('Transcript copied'); } catch { toast('Copy failed'); } });
      $('#retry')?.addEventListener('click', async () => {
        const S = new Session(d);
        S.d.chunks.filter(c => c.status !== 'done').forEach(c => { c.status = 'pending'; S.queue.push(c.idx); });
        S.d.status = 'processing'; await S.save();
        toast('Retrying…');
        S.on(() => { if (tab === 'transcript') render(); });
        await S.pump();
        S.d.status = 'done'; await S.save(); render();
      });
    } else {
      const qa = d.qa || [];
      body.innerHTML = `<div class="qa">${qa.length ? qa.map(x => `<div class="q">${esc(x.q)}</div><div class="a notes-lite">${x.a ? renderMarkdown(x.a) : '…'}</div>`).join('')
        : '<div class="waiting">Ask anything about this lecture.<br>“What did he say about Okazaki fragments?”<br>“Explain the second point more simply.”</div>'}</div>`;
      Quran.fill(body);
      $('#bar').innerHTML = `<div class="askbar"><input id="q" placeholder="Ask about this lecture" enterkeyhint="send" autocomplete="off"><button id="send" aria-label="Send">${ICON.send}</button></div>`;
      const send = async () => {
        const q = $('#q').value.trim(); if (!q) return;
        $('#q').value = ''; $('#q').blur();
        d.qa = [...(d.qa || []), { q, a: '' }]; await DB.put('sessions', d); await render();
        const history = (d.qa || []).slice(-6, -1).flatMap(x => [{ role: 'user', content: x.q }, { role: 'assistant', content: x.a || '(no answer)' }]);
        try {
          const a = await claude(Settings.get().finalModel, ASK_SYSTEM, [
            { role: 'user', content: `TRANSCRIPT:\n${transcriptOf(d)}\n\nNOTES:\n${d.finalNotes || d.liveNotes || '(none)'}` },
            { role: 'assistant', content: 'Got it. What would you like to know?' },
            ...history, { role: 'user', content: q },
          ], 2000);
          d.qa[d.qa.length - 1].a = a;
        } catch (e) { d.qa[d.qa.length - 1].a = '⚠ ' + e.message; }
        await DB.put('sessions', d);
        if (tab === 'ask') { render(); setTimeout(() => body.scrollTo(0, body.scrollHeight), 50); }
      };
      $('#send').onclick = send;
      $('#q').onkeydown = e => { if (e.key === 'Enter') send(); };
    }
  };
  document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
    tab = b.dataset.t;
    document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
    body.scrollTop = 0;
    render();
  });
  const onProg = () => { if (tab === 'notes') render(); };
  window.addEventListener('vb-progress', onProg);
  App.cleanup.push(() => window.removeEventListener('vb-progress', onProg));
  const s = live(); if (s) App.cleanup.push(s.on(w => { if (w === 'status' || (tab === 'transcript' && w === 'transcript')) render(); }));
  render();
}

function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------------- settings ---------------- */
function viewSettings() {
  const s = Settings.get();
  mount(`<div class="screen">
    <div class="top"><button class="back" id="back">${ICON.back} Lectures</button></div>
    <div class="scroll">
      <h1 style="font-family:var(--serif);font-weight:400;font-size:40px;margin:2px 0 6px">Settings</h1>
      <p style="color:var(--ink3);font-size:13.5px;line-height:1.45;margin-bottom:8px">Keys are saved only on this phone and sent only to the company they belong to. Each person uses their own.</p>

      <div class="section">Transcription</div>
      <div class="field"><label>Engine</label>
        <select id="engine">
          <option value="openai">OpenAI · gpt-transcribe (≈ $0.27 / hour)</option>
          <option value="elevenlabs">ElevenLabs · Scribe v2</option>
        </select>
        <div class="help">Try both on a real lecture and keep whichever handles the English/Arabic mix better.</div></div>
      <div class="field" id="f-openai"><label>OpenAI API key</label><input id="openaiKey" type="password" autocomplete="off" placeholder="sk-…"></div>
      <div class="field" id="f-eleven"><label>ElevenLabs API key</label><input id="elevenKey" type="password" autocomplete="off" placeholder="sk_…"></div>
      <div class="field"><label>Languages spoken</label><input id="languages" placeholder="en, ar"><div class="help">Language codes as hints (OpenAI). Default: English and Arabic.</div></div>
      <div class="field"><label>Words to listen for</label><textarea id="keywords" placeholder="Okazaki fragments&#10;sabr&#10;Dr. Ahmed"></textarea><div class="help">Names and terms that come up a lot, one per line. Helps spelling.</div></div>
      <div class="field"><label>Context (optional)</label><input id="context" placeholder="e.g. York biology lectures; Friday halaqa at the masjid"></div>

      <div class="section">Notes</div>
      <div class="field"><label>Anthropic API key (Claude)</label><input id="anthropicKey" type="password" autocomplete="off" placeholder="sk-ant-…"></div>
      <div class="row2">
        <div class="field"><label>Live notes model</label><select id="liveModel">
          <option value="claude-haiku-5-5">Haiku (fast)</option><option value="claude-sonnet-5-5">Sonnet</option></select></div>
        <div class="field"><label>Final notes model</label><select id="finalModel">
          <option value="claude-sonnet-5-5">Sonnet</option><option value="claude-opus-5-5">Opus (best)</option><option value="claude-haiku-5-5">Haiku</option></select></div>
      </div>
      <div class="row2">
        <div class="field"><label>Transcript every</label><select id="chunkSec">
          <option value="12">12 s</option><option value="20">20 s</option><option value="30">30 s</option></select></div>
        <div class="field"><label>Notes update every</label><select id="notesEverySec">
          <option value="90">1.5 min</option><option value="150">2.5 min</option><option value="240">4 min</option></select></div>
      </div>
      <div class="actions">
        <button class="btn primary full" id="save">Save</button>
        <button class="btn full" id="test">Test my keys</button>
      </div>
      <p id="testOut" style="color:var(--ink2);font-size:14px;line-height:1.5;white-space:pre-line"></p>
      <p style="color:var(--ink3);font-size:12.5px;line-height:1.5;margin-top:18px">Tip: in Safari, tap Share › Add to Home Screen so Verbatim opens full screen like an app. Qur’an text comes from alquran.cloud (Uthmani script, Saheeh International translation).</p>
    </div>
  </div>`);
  for (const k of Object.keys(DEFAULTS)) { const el = $('#' + k); if (el) el.value = s[k]; }
  const showEngine = () => { const e = $('#engine').value; $('#f-openai').style.display = e === 'openai' ? '' : 'none'; $('#f-eleven').style.display = e === 'elevenlabs' ? '' : 'none'; };
  $('#engine').onchange = showEngine; showEngine();
  const collect = () => {
    const n = { ...Settings.get() };
    for (const k of Object.keys(DEFAULTS)) { const el = $('#' + k); if (el) n[k] = typeof DEFAULTS[k] === 'number' ? +el.value : el.value.trim(); }
    return n;
  };
  $('#back').onclick = () => { Settings.set(collect()); go('#/'); };
  $('#save').onclick = () => { Settings.set(collect()); toast('Saved'); };
  $('#test').onclick = async () => {
    Settings.set(collect());
    const out = $('#testOut'); out.textContent = 'Testing…';
    const lines = [];
    try { await claude(Settings.get().liveModel, 'Reply with OK.', [{ role: 'user', content: 'Say OK' }], 5); lines.push('✓ Claude key works'); }
    catch (e) { lines.push('✗ Claude: ' + e.message); }
    try {
      const silence = encodeWav(new Int16Array(TARGET_SR));   // 1 s of silence
      await transcribeChunk(silence, ''); lines.push(`✓ ${Settings.get().engine === 'openai' ? 'OpenAI' : 'ElevenLabs'} key works`);
    } catch (e) { lines.push(`✗ Transcription: ${e.message}`); }
    try { await Quran.ayah(1, 1); lines.push('✓ Qur’an text service reachable'); } catch { lines.push('✗ Qur’an text service unreachable right now'); }
    out.textContent = lines.join('\n');
  };
}

/* ---------------- boot ---------------- */
window.addEventListener('beforeunload', e => { if (App.session?.d.status === 'recording') { e.preventDefault(); e.returnValue = ''; } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
// Sessions left mid-processing by a closed page: offer to finish them on open.
(async () => {
  const list = await DB.all('sessions');
  for (const d of list) {
    if (d.status === 'processing') { d.status = d.finalNotes ? 'done' : 'error'; if (!d.finalNotes) d.error = 'Notes weren’t finished (the app was closed). Tap “Write final notes”.'; await DB.put('sessions', d); }
  }
  route();
})();
