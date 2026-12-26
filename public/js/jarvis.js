// JARVIS: spatial voice assistant powered by Google Gemini API (clean glass card UI).
//  · Say "Hey Jarvis, …" (wake word, on by default) or tap the JARVIS button and speak.
//  · Common commands run instantly on the headset; everything else goes to Gemini on the PC
//    (/jarvis/ask), which answers with a spoken reply plus spatial OS actions.
//  · "Scan" sends a live camera frame (browser video or native ARCore snapshot) to Gemini Vision.
import * as THREE from 'three';
import { clamp, damp } from './ui.js';
import { NotifyView, loadFonts } from './jarvis-hud.js';
import { ScanLabels } from './scan-labels.js';
import { loadArc, customModelId } from './apps/arc.js';

// ARC's model library is ~250 KB: fetch it in the background shortly after start.
setTimeout(() => loadArc().catch(() => {}), 6000);

const APP_NAMES = {
  environments: /environment|world|scenery/, cinema: /cinema|movie|theat(er|re)/, planets: /planet|solar/,
  showroom: /showroom|product|drone/, music: /music|song/, widgets: /widget|clock/, display: /display|setting/,
  desktop: /pc|computer|desktop|screen|laptop/,
  arc: /^(the )?arc$|^arc |model viewer|3d models?|hologram(s)?$/,
  boxing: /boxing|boxer|^box$|fight/,
  walk: /^walk$|walk(ing)? (world|mode|app)|courtyard|sponza/,
  repulsor: /repulsor|game|iron ?man|suit/,
};
// Checked in order: the first match wins (so "snowy forest" is the snow, not the forest).
const ENV_NAMES = [
  ['snow', /snowy|snow forest|winter forest/], ['milkyway', /milky ?way|night sky|stars|galaxy/],
  ['grotto', /grotto|waterfall/], ['beach', /beach|sea ?side|ocean|coast/], ['island', /island/],
  ['alpine', /alpine|frozen lake|alps/], ['summit', /summit|mountain|peak|hill ?top/],
  ['forest', /forest|woods|jungle|nature/],
  ['space', /orbit|space|planet view/], ['sunset', /horizon|sunset|lake/], ['neon', /neon|synth|retro/],
  ['aurora', /aurora|polar|snow|northern/], ['passthrough', /passthrough|real world|my room|the room|leave/],
];
const ENV_IDS = ENV_NAMES.map(([id]) => id).filter((id) => id !== 'passthrough');
// "show me / spawn / deep dive …" a model from ARC
const ARC_ASK = /^(?:spawn|show me|show|pull up|bring up|deep dive(?: into| on)?|load|display|open|give me|let me see|i want to see)\s+(?:the |a |an |me )?(.+)$/;

// Speech engines mishear the name a lot: accept the usual variants.
const WAKE_SRC = '\\b(?:(?:hey|hi|ok|okay|yo|a)[\\s,]+)?(?:jarvis|jarviss|jarvi|jervis|jarvas|jarves|jarvus|javis|jarbis|garvis|charvis|travis)\\b[,.!?\\s]*';
const WAKE_ANY = new RegExp(WAKE_SRC, 'i');
// Text after the LAST wake word in a transcript, or null if there is none.
function afterWake(text) {
  const re = new RegExp(WAKE_SRC, 'gi');
  let m;
  let last = null;
  while ((m = re.exec(text))) { last = m; if (m[0] === '') re.lastIndex++; }
  return last ? text.slice(last.index + last[0].length).trim() : null;
}

const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;

// ---------------------------------------------------------------------------
// Voice priming. iOS only grants the microphone and lets speechSynthesis talk when they are
// first used inside a tap. app.js calls this from the Start button; the recognizer started
// here is adopted by JARVIS as its wake-word listener.
// ---------------------------------------------------------------------------
let primed = null;      // { rec, events[] } while running
let ttsUnlocked = false;
export function primeVoice() {
  if ('speechSynthesis' in window && !ttsUnlocked) {
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
      ttsUnlocked = true;
    } catch (_) { /* no speech output */ }
  }
  const Rec = SR();
  if (!Rec || primed) return;
  try {
    const r = new Rec();
    r.lang = 'en-US';
    r.continuous = true;
    r.interimResults = true;
    const box = { rec: r, events: [] };
    // Buffer whatever happens before JARVIS adopts it.
    r.onresult = (e) => box.events.push(['result', e]);
    r.onerror = (e) => box.events.push(['error', e]);
    r.onend = () => { box.events.push(['end']); if (primed === box) primed = null; };
    r.start();
    primed = box;
  } catch (_) { primed = null; }
}
function takePrimed() {
  const p = primed;
  primed = null;
  return p;
}

// ---------------------------------------------------------------------------
export class Jarvis {
  constructor(ctx, video) {
    this.ctx = ctx;
    this.video = video;
    this.state = 'idle';          // idle | listening | thinking | speaking | scanning
    this.heard = '';
    this.reply = '';
    this.shownReply = 0;          // typewriter progress
    this.items = [];
    this.detail = '';             // longer result text of the last task
    this.level = 0;
    this.hideAt = 0;
    this.wake = !!ctx.settings.jarvisWake;
    this.timers = [];
    this.notices = [];            // {label, text, icon, until}
    this.tasks = [];              // {id, label, status}
    this.pending = [];            // finished tasks waiting for JARVIS to be free to report them
    this.fails = 0;               // recognizer restarts that failed in a row (backoff)
    this.retryAt = 0;
    this.needsTap = false;        // iOS refused to start the mic without a tap
    this.lastCheck = 0;
    this.notify = new NotifyView(this);
    // Legacy Iron Man visor HUD removed; keep lightweight no-op stub for clean glass NotifyView only.
    this.dash = { open: false, show() {}, hide() {}, draw() {}, drawAll() {}, setStyle() {}, update() {} };
    this.labels = new ScanLabels(ctx);                                   // floating labels on scanned things
    this.pickVoice();
    if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => this.pickVoice();
    loadFonts().then(() => this.redraw());
  }

  // Open = the dashboard or the notification is showing.
  get isOpen() { return this.dash.open || this.notify.open; }

  // For the Dock status line: what the microphone is doing.
  get micState() {
    if (this.rec) return this.wakeOnly ? 'wake' : 'live';
    if (this.needsTap) return 'blocked';
    return this.wake ? 'waiting' : 'off';
  }

  replyShown() { return this.reply.slice(0, Math.floor(this.shownReply)); }
  running() { return this.tasks.filter((t) => t.status === 'running'); }
  activeNotice() {
    const now = performance.now();
    this.notices = this.notices.filter((n) => n.until > now);
    return this.notices[this.notices.length - 1] || null;
  }

  redraw() {
    if (this.notify.open) this.notify.draw();
    if (this.dash.open) this.dash.draw();
  }

  // A system message (e.g. "PC screen connected", "Task Completed: …").
  notice(text, ms = 2500, { label = 'JARVIS', icon = 'bell' } = {}) {
    text = String(text).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').trim();
    this.notices.push({ label, text, icon, until: performance.now() + Math.max(1800, ms) });
    if (!this.dash.open) { this.notify.show(); this.hideAt = Math.max(this.hideAt, performance.now() + Math.max(1800, ms)); }
    this.redraw();
  }

  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.redraw();
    if (s === 'idle') this.flushPending();
  }

  // Show JARVIS: in the dashboard if it's open, otherwise as the slide-in notification.
  show() {
    if (!this.dash.open && !this.notify.open) {
      this.notify.show();
      this.ctx.sound.blip(880, 0.14, 0.04, 'sine', 1.6);
    }
    this.hideAt = 0;
    this.redraw();
  }

  // Auto-hide only ever hides the notification; the dashboard stays until you close it.
  hide() {
    this.notify.hide();
    this.items = [];
  }

  openDashboard() {
    this.ctx.sound.unlock();
    this.notify.hide();
    this.dash.show();
    this.dash.drawAll();
  }

  closeDashboard() {
    this.close();
  }

  // Dismiss: stop talking and listening for a command, hide everything. The wake word stays armed.
  close() {
    clearTimeout(this.silence);
    if (this.rec && !this.wakeOnly) this.stopListening();
    if (this.ctx.stopSpeaking) this.ctx.stopSpeaking();
    else if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.ctx.sound.duck(false);
    clearTimeout(this.speakGuard);
    this.state = 'idle';
    this.hide();
    this.labels.clear(); // the HUD frame stays: only "close the HUD" closes it
    this.heard = '';
    this.reply = '';
    this.detail = '';
    this.resumeWake(300);
  }

  // Everything off (leaving VR).
  shutdown() {
    this.off = true;
    this.close();
    this.stopListening();
    clearTimeout(this.wakeTimer);
    for (const id of this.timers) clearTimeout(id);
    this.timers = [];
  }

  // Entering VR: start listening for the wake word.
  wakeUp() {
    this.off = false;
    if (this.wake) this.listen({ wakeOnly: true });
  }

  // ---- voice out ----
  pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices();
    this.voice = vs.find((v) => /daniel/i.test(v.name) && /en[-_]GB/i.test(v.lang))
      || vs.find((v) => /en[-_]GB/i.test(v.lang))
      || vs.find((v) => /^en/i.test(v.lang)) || null;
  }

  speak(text, then) {
    this.reply = text;
    this.shownReply = 0;
    this.setState('speaking');
    this.show();
    // Optional laptop-side TTS routing for Bluetooth earbuds paired directly to the PC.
    if (this.ctx.settings.pcAudio && text) {
      this.ctx.sound.duck(true);
      clearTimeout(this.speakGuard);
      this.speakGuard = setTimeout(() => { if (this.state === 'speaking') this.afterSpeak(then); }, 4000 + text.length * 95);
      fetch('/pc/speak', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      }).then((r) => {
        if (!r.ok) throw new Error('pc speak unavailable');
        this.afterSpeak(then);
      }).catch(() => {
        if (this.state === 'speaking' && this.reply === text) this.speakLocal(text, then);
      });
      return;
    }
    this.speakLocal(text, then);
  }

  speakLocal(text, then) {
    // The mic must be off while the phone talks: otherwise JARVIS would hear himself.
    this.stopListening();
    if (!text) { this.afterSpeak(then); return; }
    if (this.ctx.speak) {
      this.ctx.sound.duck(true);
      clearTimeout(this.speakGuard);
      let done = false;
      const finish = () => { if (!done) { done = true; if (this.state === 'speaking') this.afterSpeak(then); } };
      this.speakGuard = setTimeout(finish, 4000 + text.length * 100);
      setTimeout(() => {
        if (this.state === 'speaking' && this.reply === text) {
          this.ctx.speak(text, { lang: 'en-GB', rate: 1.02, onEnd: finish });
        }
      }, 120);
      return;
    }
    if (!('speechSynthesis' in window)) { this.afterSpeak(then); return; }
    speechSynthesis.cancel();
    // Lower the UI sounds under the voice so they don't crackle over it.
    this.ctx.sound.duck(true);
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice ? this.voice.lang : 'en-GB';
    u.rate = 1.03;
    u.pitch = 0.95;
    u.volume = 1;
    u.onboundary = () => { this.level = 1; };
    u.onend = () => this.afterSpeak(then);
    u.onerror = () => this.afterSpeak(then);
    clearTimeout(this.speakGuard);
    // A short gap lets iOS switch the audio route from "recording" back to the speaker.
    setTimeout(() => { if (this.state === 'speaking' && this.reply === text) speechSynthesis.speak(u); }, 160);
    // Safari sometimes never fires onend: don't get stuck
    this.speakGuard = setTimeout(() => { if (this.state === 'speaking') this.afterSpeak(then); }, 3000 + text.length * 90);
  }

  afterSpeak(then) {
    clearTimeout(this.speakGuard);
    this.ctx.sound.duck(false);
    if (this.state !== 'speaking') return;
    this.shownReply = this.reply.length;
    // the notification stays long enough to read, then slides away
    this.hideAt = performance.now() + (this.items.length || this.detail ? 12000 : 7000);
    this.setState('idle');
    if (then) then();
    this.resumeWake(350);
  }

  // ---- voice in ----
  recognizer() {
    const Rec = SR();
    if (!Rec) return null;
    const r = new Rec();
    r.lang = 'en-US';
    r.interimResults = true;
    r.maxAlternatives = 1;
    return r;
  }

  // Called from every tap on the VR view (a user gesture): unlock speech, (re)start the mic.
  arm() {
    if (this.off) return;
    if (!ttsUnlocked) primeVoice();
    this.needsTap = false;
    this.fails = 0;
    this.retryAt = 0;
    if (this.wake && !this.rec && this.state === 'idle') this.listen({ wakeOnly: true });
  }

  resumeWake(ms) {
    clearTimeout(this.wakeTimer);
    if (!this.wake || this.off) return;
    this.wakeTimer = setTimeout(() => {
      if (this.wake && !this.rec && this.state === 'idle' && !this.needsTap) this.listen({ wakeOnly: true });
    }, ms);
  }

  // JARVIS mode: the JARVIS app, its Dock button or J. Opens the dashboard and listens.
  summon() {
    this.openDashboard();
    this.listenNow();
  }

  // Start listening for a command right now (dashboard mic button, summon).
  listenNow() {
    this.ctx.sound.unlock();
    if (!ttsUnlocked) primeVoice();
    this.items = [];
    this.detail = '';
    this.heard = '';
    this.reply = '';
    this.show();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (!this.listen({ wakeOnly: false })) {
      this.reply = SR() ? 'I could not start the microphone. Tap the screen and try again.' : 'Voice input is not available in this browser. Press J and type.';
      this.shownReply = this.reply.length;
      this.redraw();
      const typed = window.prompt && !('ontouchstart' in window) ? window.prompt('Command for JARVIS:') : null;
      if (typed) this.handle(typed);
    }
  }

  // The moment "Hey Jarvis" is heard.
  woke() {
    this.wakeOnly = false;
    this.items = [];
    this.detail = '';
    this.reply = '';
    this.heard = '';
    this.state = 'listening';
    this.show(); // slides the notification in (or lights up the dashboard if it's open)
    this.ctx.sound.blip(880, 0.12, 0.05, 'sine', 1.5);
    if (navigator.vibrate) navigator.vibrate(30);
  }

  listen({ wakeOnly }) {
    this.stopListening();
    let r = null;
    let adopted = null;
    if (wakeOnly) {
      adopted = takePrimed();
      if (adopted) r = adopted.rec;
    } else {
      const p = takePrimed();
      if (p) { try { p.rec.abort(); } catch (_) { /* gone */ } }
    }
    if (!r) r = this.recognizer();
    if (!r) return false;
    this.rec = r;
    this.wakeOnly = wakeOnly;
    if (!adopted) r.continuous = wakeOnly;
    const startedAt = performance.now();
    let gotResult = false;

    r.onresult = (e) => {
      // Rebuild the whole transcript each time (Safari repeats earlier results).
      let full = '';
      let lastFinal = false;
      for (let i = 0; i < e.results.length; i++) {
        full += `${e.results[i][0].transcript} `;
        lastFinal = e.results[i].isFinal;
      }
      full = full.replace(/\s+/g, ' ').trim();
      gotResult = true;
      this.fails = 0;
      this.level = 1;
      if (this.wakeOnly) {
        const rest = afterWake(full);
        if (rest === null) {
          // nothing for us: keep the transcript from growing forever
          if (full.length > 240) { this.stopListening(); this.resumeWake(150); }
          return;
        }
        this.woke();
        this.wakeCut = full.length - rest.length;
        this.heard = rest;
        this.redraw();
        if (rest && lastFinal && !r.continuous) { this.finishHearing(rest); return; }
        this.armSilence(rest ? 1300 : 4500);
        return;
      }
      const after = afterWake(full);
      this.heard = after !== null ? after : full.slice(this.wakeCut || 0).trim();
      this.redraw();
      if (lastFinal && !r.continuous) this.finishHearing(this.heard);
      else this.armSilence(this.heard ? 1300 : 4500);
    };

    r.onerror = (e) => {
      const err = e.error;
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        // iOS: microphone denied, the page needs a tap first, or Siri & Dictation is off.
        this.needsTap = true;
        if (performance.now() - (this.lastMicToast || 0) > 15000) {
          this.lastMicToast = performance.now();
          this.ctx.toast(err === 'service-not-allowed'
            ? '🎙 Turn on Dictation: Settings › General › Keyboard › Enable Dictation'
            : '🎙 Tap the screen once to give JARVIS the microphone', 5000);
        }
        if (!this.wakeOnly && this.state === 'listening') {
          this.reply = err === 'service-not-allowed'
            ? 'Speech recognition is off. Turn on Dictation in Settings › General › Keyboard, then tap.'
            : 'Microphone blocked. Allow it for this site, then tap the screen.';
          this.shownReply = this.reply.length;
          this.setState('idle');
          this.redraw();
          this.hideAt = performance.now() + 7000;
        }
      } else if (err !== 'no-speech' && err !== 'aborted') {
        this.fails++;
      }
    };

    r.onend = () => {
      if (this.rec !== r) return;
      this.rec = null;
      clearTimeout(this.silence);
      if (this.state === 'listening') {
        if (this.heard) { this.state = 'listening'; this.finishHearing(this.heard); return; }
        this.setState('idle');
        this.hideAt = performance.now() + 2500;
      }
      // iOS ends recognition every so often: keep the wake word alive, backing off on failures.
      if (!gotResult && performance.now() - startedAt < 1500) this.fails++;
      const delay = this.fails ? Math.min(8000, 400 * 2 ** this.fails) : 250;
      this.retryAt = performance.now() + delay;
      this.resumeWake(delay);
    };

    if (adopted) {
      // Replay what the primed recognizer collected before we took it over.
      for (const [type, ev] of adopted.events) {
        if (type === 'result') r.onresult(ev);
        else if (type === 'error') r.onerror(ev);
        else if (type === 'end') { r.onend(); return true; }
      }
    } else {
      try { r.start(); } catch (_) { this.rec = null; return false; }
    }
    if (!wakeOnly) this.setState('listening');
    return true;
  }

  armSilence(ms) {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => this.finishHearing(this.heard), ms);
  }

  stopListening() {
    clearTimeout(this.silence);
    const r = this.rec;
    this.rec = null;
    if (r) { try { r.abort(); } catch (_) { /* ended */ } }
  }

  finishHearing(text) {
    clearTimeout(this.silence);
    if (this.state !== 'listening') return;
    this.stopListening();
    text = String(text || '').trim();
    if (!text) {
      this.setState('idle');
      this.hideAt = performance.now() + 2000;
      this.resumeWake(300);
      return;
    }
    this.handle(text);
  }

  setWake(on) {
    this.wake = on;
    this.ctx.settings.jarvisWake = on;
    this.ctx.saveSettings();
    if (on) this.arm(); else { clearTimeout(this.wakeTimer); if (this.wakeOnly) this.stopListening(); }
  }

  // ---- understanding ----
  async handle(text) {
    this.heard = text;
    this.reply = '';
    this.setState('thinking');
    this.show();
    let local = this.localIntent(text.toLowerCase());
    // ARC: while it's open, its own phrases ("AR mode", "explode it", "open the faceplate") come
    // first, unless the line is clearly a NeoView command (hand tracking, home, music…).
    const clean = text.toLowerCase().replace(WAKE_ANY, '').replace(/[.!?]+$/, '').trim();
    const arcFirst = (!local || (local.actions || []).every((a) => a.do === 'open' || a.do === 'environment'))
      && clean.split(/\s+/).length <= 8 && !/\b(why|how|what|who|when|explain|tell me|and then)\b/.test(clean);
    if (!(local && local.dismiss) && arcFirst && clean) {
      const arc = this.ctx.apps.arc;
      if (arc && arc.isOpen) {
        const said = await arc.command(clean);
        if (said) { if (this.state === 'thinking') this.speak(said); return; }
      } else if (!local) {
        const intent = await this.arcIntent(clean);
        if (intent) local = intent;
      }
    }
    if (local) {
      if (local.dismiss) { this.close(); return; }
      this.run(local.actions || []);
      if (local.scan) return;
      this.speak(local.say);
      return;
    }
    try {
      const r = await fetch('/jarvis/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, state: this.snapshot() }),
      });
      const j = await r.json();
      if (!r.ok) { const e = new Error(j.error || r.status); e.say = j.say; throw e; }
      if (this.state !== 'thinking') return; // dismissed meanwhile
      const hasScan = (j.actions || []).some((a) => a && a.do === 'scan');
      this.run(j.actions || []);
      if (!hasScan) this.speak(j.say || 'Done.');
      else if (j.say) this.reply = j.say;
    } catch (err) {
      if (this.state === 'thinking') this.speak(err.say || 'I can\'t reach my systems on the PC right now, sir. Is the NeoView server running?');
    }
  }

  // The app you're using right now: games first, then whatever else is open.
  foreground() {
    const order = ['boxing', 'repulsor', 'arc', 'cinema', 'desktop', 'planets', 'showroom', 'music', 'widgets', 'environments', 'display'];
    return order.find((k) => this.ctx.apps[k] && this.ctx.apps[k].isOpen) || null;
  }

  snapshot() {
    const ctx = this.ctx;
    const open = Object.entries(ctx.apps).filter(([, a]) => a && a.isOpen).map(([k]) => k).filter((k) => k !== 'jarvis');
    return {
      environment: ctx.immersion.target === 0 ? 'passthrough' : ctx.env.currentId,
      immersion: Math.round(ctx.immersion.target * 100),
      openApps: open,
      foregroundApp: this.foreground(),
      game: (() => { const fg = this.foreground(); const a = fg && this.ctx.apps[fg]; return a && a.voiceState ? a.voiceState() : undefined; })(),
      homeOpen: ctx.home.isOpen,
      handTracking: ctx.handsOn(),
      followMode: ctx.follow(),
      pcScreenConnected: !!(ctx.apps.desktop && ctx.apps.desktop.connected),
    };
  }

  // "Show me the Mark 42", "deep dive into the heart", "everything on Iron Man": ARC models.
  async arcIntent(t) {
    let lib;
    try { lib = await loadArc(); } catch (_) { return null; }
    const m = ARC_ASK.exec(t);
    const what = m ? m[1] : /^(?:everything|all) (?:on|about|from) /.test(t) ? t : null;
    if (!what) return null;
    const coll = /^(everything|all)\b|collection|suits/.test(what) || /^(everything|all) /.test(t) ? lib.resolveCollection(what) : null;
    if (coll) return { say: `Here's everything on ${lib.collectionOf(coll).name}.`, actions: [{ do: 'arc', collection: coll }] };
    if (customModelId(what)) return { say: 'Mark 50 arc reactor, coming up. Pinch it to open it, then pick a layer to customise.', actions: [{ do: 'arc', model: customModelId(what) }] };
    const id = lib.resolveCatalogId(what);
    if (id) { const e = lib.catalogEntry(id); return { say: `${e ? e.name : 'Model'}, coming up.`, actions: [{ do: 'arc', model: id }] }; }
    const c2 = lib.resolveCollection(what);
    if (c2) return { say: `Here's everything on ${lib.collectionOf(c2).name}.`, actions: [{ do: 'arc', collection: c2 }] };
    return null;
  }

  // Instant replies for the everyday commands (no round trip to the PC).
  localIntent(t) {
    t = t.replace(WAKE_ANY, '').replace(/[.!?]+$/, '').trim();
    if (/^pin( this| window)?( to( the)? (wall|desk|surface))?$/.test(t)) return { say: 'Pinning window to surface.', actions: [{ do: 'pin' }] };
    if (/^(show|open|turn on)( the)? (fps|stats|diagnostics)( pill| hud)?$/.test(t)) return { say: 'Diagnostics pill online.', actions: [{ do: 'diagnostics', on: true }] };
    if (/^(hide|close|turn off)( the)? (fps|stats|diagnostics)( pill| hud)?$/.test(t)) return { say: 'Diagnostics pill hidden.', actions: [{ do: 'diagnostics', on: false }] };
    // The app in front of you (a game, ARC, cinema…) gets first say: "close the game", "pause",
    // "switch to real world", "rematch"… go straight to it.
    const fg = this.foreground();
    if (fg) {
      if (/^(close|exit|quit|leave|end|shut)( down)?( the| this| my)?( game| app| match| fight| boxing| repulsor( strike)?| it)?( now| please)?$/.test(t) && !/^(close|shut)( down)?$/.test(t)) {
        return { say: 'Closing it.', actions: [{ do: 'close', app: fg }] };
      }
      const app = this.ctx.apps[fg];
      const say = app && app.voiceMatch ? app.voiceMatch(t) : null;
      if (say) return { say, actions: [{ do: 'app', app: fg, cmd: t }] };
    }
    if (/^(close|dismiss|hide)( yourself| jarvis)?$|^(that'?s all|never ?mind|cancel|go away|goodbye|bye|stop)$/.test(t)) return { dismiss: true };
    // Only short, single commands are handled here; anything compound ("open X and tell me…")
    // or conversational goes to Claude.
    if (t.split(/\s+/).length > 7 || /\b(and|then|also|why|how|which|explain|tell me)\b/.test(t)) {
      if (!/^(scan|analy[sz]e|what (do you see|am i looking at))/.test(t)) return null;
    }
    const on = /\b(on|enable|start|activate)\b/.test(t);
    const off = /\b(off|disable|stop|deactivate)\b/.test(t);
    let m;
    if (/^(scan|analy[sz]e|what (do you see|am i looking at|is (this|that|in front of me)))/.test(t)) return { actions: [{ do: 'scan', question: t }], scan: true };
    if (/recenter|re-center|center (the )?(view|everything)/.test(t)) return { say: 'Recentered.', actions: [{ do: 'recenter' }] };
    if (/^(go )?home$|show (me )?(the )?home|open home/.test(t)) return { say: 'Home.', actions: [{ do: 'home' }] };
    if (/hand(s)? ?tracking|track my hand/.test(t) && (on || off)) return { say: on && !off ? 'Hand tracking online. Pinch to select.' : 'Hand tracking disabled.', actions: [{ do: 'hands', on: on && !off }] };
    if (/follow( me)?( mode)?/.test(t) && (on || off)) return { say: on && !off ? 'Windows will follow you, sir.' : 'Windows will stay where you put them.', actions: [{ do: 'follow', on: on && !off }] };
    if (/always listen|wake word/.test(t) && (on || off)) { this.setWake(on && !off); return { say: on && !off ? 'I\'ll listen for my name.' : 'Understood. Tap when you need me.' }; }
    if ((m = /(?:immersion|immersive)\D*(\d{1,3})/.exec(t))) return { say: `Immersion at ${m[1]} percent.`, actions: [{ do: 'immersion', value: Number(m[1]) }] };
    if ((m = /^(?:search )?youtube (?:for )?(.+)$|^(?:search|look up) (.+) on youtube$|^play (.+) on youtube$/.exec(t))) {
      const q = m[1] || m[2] || m[3];
      return { say: `Searching YouTube for ${q}.`, actions: [{ do: 'youtube', query: q }] };
    }
    if (/take me (for|on) a walk|^(let'?s )?(go for a )?walk$|walk(ing)? (world|mode)|^open walk$|courtyard/.test(t)) return { say: 'Opening the courtyard. Mind the columns.', actions: [{ do: 'open', app: 'walk' }] };
    if (/\bbox(ing)?\b|^(let'?s |i want to )?fight$|punching game/.test(t) && !/^(close|exit|quit|stop)/.test(t)) return { say: 'Gloves on. Touch gloves to start.', actions: [{ do: 'open', app: 'boxing' }] };
    if (/^(let'?s |i want to )?play( a| the| my)? (game|repulsor( strike)?)$|iron ?man game|^suit up$|^repulsor( strike)?$/.test(t)) return { say: 'Suiting up, sir. Close a fist to fire.', actions: [{ do: 'open', app: 'repulsor' }] };
    if (/^(stop|pause) (the )?music$/.test(t)) return { say: 'Music stopped.', actions: [{ do: 'music_stop' }] };
    if (/^(play )?(some )?music$/.test(t)) return { say: 'Playing something calm.', actions: [{ do: 'music', mood: 'calm' }] };
    if ((m = /^(?:take me to|go to|switch to|show me|open|load)\s+(?:the\s+)?(.+)$/.exec(t))) {
      const what = m[1];
      for (const [id, re] of ENV_NAMES) if (re.test(what)) return { say: id === 'passthrough' ? 'Returning you to the room.' : 'Right away.', actions: [{ do: 'environment', id }] };
      for (const [id, re] of Object.entries(APP_NAMES)) if (re.test(what)) return { say: 'Opening.', actions: [{ do: 'open', app: id }] };
    }
    if ((m = /^close\s+(?:the\s+)?(.+)$/.exec(t))) {
      if (/everything|all/.test(m[1])) return { say: 'All clear.', actions: [{ do: 'close_all' }] };
      for (const [id, re] of Object.entries(APP_NAMES)) if (re.test(m[1])) return { say: 'Closed.', actions: [{ do: 'close', app: id }] };
    }
    if (/^what('s| is) the time|^what time is it/.test(t)) return { say: `It's ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` };
    if (/^(thanks|thank you)/.test(t)) return { say: 'Always a pleasure, sir.' };
    if (!t) return { say: 'Yes, sir?' };
    return null;
  }

  // ---- doing ----
  run(actions) {
    const ctx = this.ctx;
    const pcInput = (msg) => fetch('/pc/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) }).catch(() => {});
    const desktop = () => { ctx.launch('desktop'); return ctx.apps.desktop; };
    for (const a of actions) {
      if (!a || typeof a.do !== 'string') continue;
      try {
        switch (a.do) {
          case 'open': if (ctx.appIds.includes(a.app) && a.app !== 'jarvis') ctx.launch(a.app); break;
          case 'close': if (ctx.apps[a.app]) ctx.apps[a.app].close(); break;
          case 'app': { const app = ctx.apps[a.app]; if (app && app.isOpen && app.voice) app.voice(String(a.cmd || '')); break; }
          case 'close_all': for (const [k, app] of Object.entries(ctx.apps)) if (k !== 'jarvis' && app.isOpen) app.close(); ctx.home.close(); break;
          case 'home': ctx.home.open(); break;
          case 'environment':
            if (a.id === 'passthrough') ctx.immersion.set(0);
            else if (ENV_IDS.includes(a.id)) ctx.setEnvironment(a.id);
            break;
          case 'arc': {
            const arc = ctx.apps.arc;
            if (arc && arc.isOpen) {
              if (a.model) arc.showModel(a.model);
              else if (a.collection) arc.showCollection(a.collection);
            } else {
              ctx.arcRequest = a.model ? { model: String(a.model) } : a.collection ? { collection: String(a.collection) } : null;
              ctx.launch('arc');
            }
            if (a.cmd) ctx.apps.arc.command(String(a.cmd));
            break;
          }
          case 'immersion': ctx.immersion.set(clamp(Number(a.value) / 100, 0, 1)); break;
          case 'follow': ctx.setFollow(!!a.on); break;
          case 'hands': ctx.setHands(!!a.on); break;
          case 'recenter': ctx.recenter(); break;
          case 'music': ctx.launch('music'); ctx.apps.music.playMood(['calm', 'cosmic', 'pulse'].includes(a.mood) ? a.mood : 'calm'); break;
          case 'music_stop': if (ctx.apps.music) ctx.apps.music.stop(); break;
          case 'scan': this.scan(a.question); break;
          case 'diagnostics': if (ctx.setDiagnostics) ctx.setDiagnostics(!!a.on); break;
          case 'task': this.startTask(a.goal, a.label); break;
          case 'timer': this.timer(Number(a.seconds) || 60, String(a.label || 'Timer')); break;
          case 'pc_open': if (/^https?:\/\//.test(a.url)) desktop().openUrl(a.url); break;
          case 'youtube': desktop().openUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent(String(a.query || ''))}`); break;
          case 'pc_key': pcInput({ type: 'key', key: String(a.key) }); break;
          case 'pc_type': pcInput({ type: 'type', text: String(a.text || '') }); break;
          case 'pc_scroll': pcInput({ type: 'scroll', delta: a.dir === 'up' ? 480 : -480 }); break;
          default:
        }
      } catch (err) { console.warn('[jarvis action]', a, err); }
    }
  }

  timer(sec, label) {
    sec = clamp(Math.round(sec), 1, 6 * 3600);
    const id = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== id);
      this.ctx.toast(`⏰ ${label}`, 5000);
      this.speak(`Sir, your ${label.toLowerCase()} is done.`);
    }, sec * 1000);
    this.timers.push(id);
  }

  // ---- scanning (browser video OR native ARCore camera snapshot) ----
  async scan(question) {
    const v = this.video;
    this.items = [];
    this.detail = '';
    this.setState('scanning');
    this.show();
    this.scanT = 0;
    let image = '';
    if (window.VRXNative && typeof window.VRXNative.captureFrame === 'function') {
      try { image = String(window.VRXNative.captureFrame() || ''); } catch (_) {}
    }
    if (!image) {
      if (!v.videoWidth) { this.setState('thinking'); this.speak('My optical sensors are offline.'); return; }
      const w = 1024;
      const h = Math.round(w * v.videoHeight / v.videoWidth);
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      cv.getContext('2d').drawImage(v, 0, 0, w, h);
      image = cv.toDataURL('image/jpeg', 0.82);
    }
    // where the head pointed when the picture was taken: labels are pinned in that frame
    const shotQuat = this.ctx.camera.getWorldQuaternion(new THREE.Quaternion());
    this.labels.clear();
    try {
      const r = await fetch('/jarvis/scan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, question: question || 'What do you see?' }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (this.state !== 'scanning') return; // dismissed meanwhile
      this.items = j.items || [];
      this.labels.show(this.items, shotQuat);
      this.redraw();
      this.setState('thinking'); // let speak() switch from here
      this.speak(j.say || 'Scan complete.');
    } catch (_) {
      if (this.state !== 'scanning') return;
      this.setState('thinking');
      this.speak('The scan failed, sir. I couldn\'t reach the analysis system.');
    }
  }

  // ---- tasks: internet lookups and work on the PC, done by Claude on the PC ----
  async startTask(goal, label) {
    goal = String(goal || '').trim();
    label = String(label || 'Task').trim().slice(0, 40) || 'Task';
    if (!goal) return;
    const t = { id: null, label, status: 'running' };
    this.tasks.push(t);
    this.redraw();
    try {
      const r = await fetch('/jarvis/task', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal, label }),
      });
      const j = await r.json();
      if (!r.ok || !j.id) throw new Error(j.error || r.status);
      t.id = j.id;
      this.pollTask(t);
    } catch (_) {
      t.status = 'error';
      this.finishTask(t, { say: 'I couldn\'t start that task, sir. Is the NeoView server running on the PC?', detail: '' });
    }
  }

  pollTask(t) {
    const tick = async () => {
      if (this.off) { t.status = 'error'; return; }
      try {
        const r = await fetch(`/jarvis/task?id=${encodeURIComponent(t.id)}`);
        const j = await r.json();
        if (j.status && j.status !== 'running') { t.status = j.status; this.finishTask(t, j); return; }
      } catch (_) { /* server busy: try again */ }
      t.poll = setTimeout(tick, 2500);
    };
    t.poll = setTimeout(tick, 2500);
  }

  // A task ended: report it now, or as soon as JARVIS isn't busy with something else.
  finishTask(t, res) {
    this.tasks = this.tasks.filter((x) => x !== t);
    this.pending.push({ t, res });
    this.flushPending();
  }

  flushPending() {
    if (this.state !== 'idle' || !this.pending.length || this.off) return;
    const { t, res } = this.pending.shift();
    const ok = t.status === 'done';
    this.items = [];
    this.heard = '';
    this.detail = String(res.detail || '').slice(0, 400);
    this.notice(t.label, 12000, { label: ok ? 'Task Completed' : 'Task Failed', icon: ok ? 'check' : 'close' });
    this.ctx.sound.blip(ok ? 1175 : 330, 0.16, 0.04, 'sine', ok ? 1.3 : 0.8);
    this.speak(String(res.say || (ok ? `${t.label} is done, sir.` : `I couldn't finish ${t.label}, sir.`)));
  }

  // ---- per frame ----
  update(t, dt) {
    // keep the wake word alive even if a restart was missed
    if (t - this.lastCheck > 2) {
      this.lastCheck = t;
      if (this.wake && !this.off && !this.rec && !this.needsTap && this.state === 'idle' && performance.now() > this.retryAt
        && !('speechSynthesis' in window && speechSynthesis.speaking)) this.listen({ wakeOnly: true });
      // a notice ran out: show what's next
      if (this.lastNotice && !this.activeNotice()) { this.lastNotice = null; this.redraw(); }
      this.lastNotice = this.activeNotice();
    }
    this.level = damp(this.level, 0, 3, dt);
    this.notify.update(t, dt);
    this.dash.update(t, dt);
    this.labels.update(t, dt);

    if (this.shownReply < this.reply.length && t - (this.lastType || 0) > 0.05) {
      this.lastType = t;
      this.shownReply = Math.min(this.reply.length, this.shownReply + Math.max(2, dt * 40 * 3));
      this.redraw();
    }
    if (this.hideAt && performance.now() > this.hideAt && this.state === 'idle' && !this.activeNotice()) {
      this.hideAt = 0;
      this.hide();
      this.reply = '';
      this.detail = '';
      if (this.dash.open) this.dash.draw();
    }
  }
}
