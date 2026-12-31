import {
  buildBeatMakerApp,
  buildBudgetTrackerApp,
  buildDevToolkitApp,
  buildFlashcardsApp,
  buildKanbanBoardApp,
  buildMarkdownNotesApp,
  buildSketchpadApp,
  buildTicTacToeApp,
} from '../shared/buildTemplatesExtra';

/**
 * Axiom Build Mode — pure HTML extraction, summary parsing, and
 * 100% self-contained Local Engine interactive app generator.
 */

export interface BuildGenerationResult {
  title: string;
  summary: string;
  html: string;
  engineUsed: 'cloud' | 'local';
}

export const BUILDER_SYSTEM_INSTRUCTION = [
  'You are Axiom Build, an expert web application builder.',
  'When the user asks to build or modify an app, respond with:',
  '1. A concise 1-2 sentence plain-English summary of what you built or changed (outside the code block).',
  '2. Exactly ONE complete, self-contained, runnable HTML5 document inside a ```html ... ``` code block.',
  '',
  'Rules for the HTML code:',
  '- Must be a single self-contained file with inline <style> and <script> (no external CDN scripts, no broken image URLs, no build tools required).',
  '- Every button, input, form, game control, or interactive widget MUST work completely with real JavaScript logic.',
  '- Use clean, modern, high-contrast typography and spacing. Default to a crisp light theme unless the user asks for dark mode or a neon/arcade aesthetic.',
  '- Never use window.alert, window.confirm, or window.prompt; render inline UI feedback instead.',
  '- When current app code is provided, preserve all existing working features and apply the user requested edits cleanly.',
].join('\n');

/**
 * Extracts a clean runnable HTML5 document from LLM output (fenced or raw).
 * If only an HTML snippet is found, wraps it into a complete document.
 */
export function extractRunnableHtml(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Prefer explicit ```html ... ``` fenced block
  const htmlFence = trimmed.match(/```(?:html|htm)\s*\n([\s\S]*?)```/i);
  let candidate = htmlFence ? htmlFence[1].trim() : '';

  // 2. Fallback: generic fenced block containing HTML tags
  if (!candidate) {
    const anyFence = trimmed.match(/```\s*\n([\s\S]*?)```/);
    if (anyFence && /<(?:!doctype|html|head|body|div|main|section|canvas|svg|script|style)\b/i.test(anyFence[1])) {
      candidate = anyFence[1].trim();
    }
  }

  // 3. Fallback: raw <!doctype html> or <html> in response text
  if (!candidate) {
    const rawDoc = trimmed.match(/(<!doctype\s+html[\s\S]*<\/html>|<html[\s\S]*<\/html>)/i);
    if (rawDoc) {
      candidate = rawDoc[1].trim();
    }
  }

  if (!candidate) return null;

  // If it's already a full HTML document, return as-is
  if (/<!doctype\s+html/i.test(candidate) || /<html[\s>]/i.test(candidate)) {
    return candidate;
  }

  // Wrap partial HTML snippet into a clean runnable document
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '  <style>',
    '    * { box-sizing: border-box; }',
    '    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAFAFB; color: #0F172A; padding: 24px; }',
    '  </style>',
    '</head>',
    '<body>',
    candidate,
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * Extracts a short title from the generated HTML <title> tag or derives one from the prompt.
 */
export function extractTitleFromHtml(html: string, fallbackPrompt: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (match) {
    const clean = match[1].replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && clean.length <= 64) {
      return clean;
    }
  }
  const cleanedPrompt = fallbackPrompt
    .replace(/^(?:please\s+)?(?:build|create|make|generate|design|write)\s+(?:me\s+)?(?:a|an|the)?\s*/i, '')
    .trim();
  if (!cleanedPrompt) return 'Untitled App';
  let title = cleanedPrompt;
  if (title.length > 44) {
    const cut = title.slice(0, 44).replace(/\s+\S*$/, '').trim();
    title = cut.length >= 8 ? cut : title.slice(0, 44).trim();
  }
  title = title.replace(/[,:;\-]+$/, '').trim();
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/**
 * Extracts the human-readable summary outside the fenced code block.
 */
export function extractBuildSummary(rawText: string, title: string): string {
  const withoutCode = rawText
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!doctype\s+html[\s\S]*<\/html>/gi, '')
    .replace(/<html[\s\S]*<\/html>/gi, '')
    .trim();

  const lines = withoutCode
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter(Boolean);

  if (lines.length > 0) {
    const joined = lines.slice(0, 3).join(' ');
    if (joined.length <= 480) return joined;
    const cut = joined.slice(0, 480).replace(/\s+\S*$/, '').trim();
    return cut ? `${cut}…` : joined.slice(0, 480);
  }
  return `Built "${title}" and loaded it in the live preview. Click Run anytime or ask for changes.`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ACCENT_MAP: Array<{ pattern: RegExp; color: string; hover: string; name: string }> = [
  { pattern: /\b(emerald|green|mint)\b/i, color: '#059669', hover: '#047857', name: 'emerald green' },
  { pattern: /\b(red|crimson|rose)\b/i, color: '#DC2626', hover: '#B91C1C', name: 'crimson red' },
  { pattern: /\b(purple|violet|indigo)\b/i, color: '#6D28D9', hover: '#5B21B6', name: 'violet' },
  { pattern: /\b(orange|amber|gold)\b/i, color: '#D97706', hover: '#B45309', name: 'warm amber' },
  { pattern: /\b(pink|magenta|fuchsia)\b/i, color: '#DB2777', hover: '#BE185D', name: 'rose pink' },
  { pattern: /\b(teal|cyan)\b/i, color: '#0D9488', hover: '#0F766E', name: 'teal' },
  { pattern: /\b(blue|cobalt|navy)\b/i, color: '#1D4ED8', hover: '#1E40AF', name: 'cobalt blue' },
];

function injectStyleOverride(html: string, id: string, css: string): string {
  const re = new RegExp(`<style id="${id}">[\\s\\S]*?<\\/style>\\n?`, 'i');
  const next = html.replace(re, '');
  const tag = `<style id="${id}">${css}</style>`;
  return /<\/head>/i.test(next) ? next.replace(/<\/head>/i, `${tag}\n</head>`) : `${tag}\n${next}`;
}

/**
 * Applies clean local edits (theme, accent colors, fonts, density, animations,
 * rename, export/reset toolbar, search bar) onto existing app HTML when iterating locally.
 */
function tryApplyLocalIterativeEdit(prompt: string, currentCode: string): BuildGenerationResult | null {
  const lower = prompt.toLowerCase();
  const wantsNewApp = /\b(build|create|make|start)\s+(?:a\s+|an\s+)?new\b/i.test(lower);
  if (wantsNewApp) return null;

  const changes: string[] = [];
  let updated = currentCode;

  if (/\b(dark\s*mode|dark\s*theme|make\s+it\s+dark|night\s*mode)\b/i.test(lower)) {
    const css = `:root{--bg:#0B1120;--surface:#111827;--border:#1F2937;--ink:#F8FAFC;--muted:#94A3B8;}body{background:#0B1120!important;color:#F8FAFC!important;}.card,.panel,.box,.app,.board-wrap,.container,.shell,.col,.kpi,.chart,.screen{background:#111827!important;color:#F8FAFC!important;border-color:#1F2937!important;}.side{background:#0F172A!important;border-color:#1F2937!important;}input,select,textarea{background:#0F172A!important;color:#F8FAFC!important;border-color:#334155!important;}.ghost,button.ghost,.acts button{background:#1E293B!important;color:#E2E8F0!important;border-color:#334155!important;}.acts button:hover{background:#334155!important;}.count{background:#334155!important;color:#F8FAFC!important;}.col-head,.muted,.sub,small,th{color:#94A3B8!important;}tr,td,th,.note-btn{border-color:#1F2937!important;}`;
    updated = injectStyleOverride(updated, 'axiom-theme-override', css);
    changes.push('switched to dark mode');
  } else if (/\b(light\s*mode|light\s*theme|make\s+it\s+light|white\s+background)\b/i.test(lower)) {
    updated = updated.replace(/<style id="axiom-theme-override">[\s\S]*?<\/style>\n?/i, '');
    changes.push('restored light mode');
  }

  for (const accent of ACCENT_MAP) {
    if (accent.pattern.test(lower) && /\b(color|accent|theme|button|make|change|switch|turn|use)\b/i.test(lower)) {
      const css = `:root{--accent:${accent.color};--accent-hover:${accent.hover};}button.primary,.btn-primary,.cell-btn.on,.bar-fill,.fill,.pad.on{background:${accent.color}!important;border-color:${accent.color}!important;}button.primary:hover,.btn-primary:hover{background:${accent.hover}!important;}`;
      updated = injectStyleOverride(updated, 'axiom-accent-override', css);
      changes.push(`updated the accent color to ${accent.name}`);
      break;
    }
  }

  if (/\b(serif|editorial\s+font|classic\s+font)\b/i.test(lower)) {
    updated = injectStyleOverride(updated, 'axiom-font-override', `body,button,input,select,textarea{font-family:Georgia,'Times New Roman',serif!important;}`);
    changes.push('switched typography to serif');
  } else if (/\b(mono|monospace|code\s+font|terminal\s+font)\b/i.test(lower)) {
    updated = injectStyleOverride(updated, 'axiom-font-override', `body,button,input,select,textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace!important;}`);
    changes.push('switched typography to monospace');
  } else if (/\b(sans|modern\s+font|clean\s+font|reset\s+font)\b/i.test(lower)) {
    updated = updated.replace(/<style id="axiom-font-override">[\s\S]*?<\/style>\n?/i, '');
    changes.push('restored clean sans-serif typography');
  }

  if (/\b(compact|tighter|denser|smaller\s+padding)\b/i.test(lower)) {
    updated = injectStyleOverride(updated, 'axiom-density-override', `body{padding:12px!important;}.app{padding:14px!important;border-radius:10px!important;}button{padding:6px 10px!important;}`);
    changes.push('applied compact spacing');
  } else if (/\b(spacious|wider|full\s*width|more\s+space)\b/i.test(lower)) {
    updated = injectStyleOverride(updated, 'axiom-density-override', `.app,.shell{max-width:1180px!important;padding:28px!important;}`);
    changes.push('expanded layout width and breathing room');
  }

  if (/\b(animate|animation|animations|smooth|motion|polish|glass)\b/i.test(lower)) {
    updated = injectStyleOverride(
      updated,
      'axiom-motion-override',
      `.app,.card,.kpi,.col{transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease;}.card:hover,.kpi:hover{transform:translateY(-2px);box-shadow:0 8px 24px rgba(15,23,42,.08);}button{transition:transform .12s ease,background .15s ease;}button:active{transform:scale(0.97);}@keyframes axFade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}.app{animation:axFade .35s ease;}`
    );
    changes.push('added smooth hover and entrance animations');
  }

  const renameMatch = prompt.match(/(?:rename(?:\s+app|\s+title)?\s+to|change\s+(?:the\s+)?title\s+to|call\s+it)\s+["']?([^"'\n.,!?]{2,48})["']?/i);
  if (renameMatch) {
    const newTitle = escapeHtml(renameMatch[1].trim());
    updated = updated.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${newTitle}</title>`);
    updated = updated.replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, `<h1>${newTitle}</h1>`);
    changes.push(`renamed the app to "${renameMatch[1].trim()}"`);
  }

  if (/\b(export|download|print|reset\s+button|save\s+data|local\s*storage)\b/i.test(lower) && !updated.includes('id="axiom-utility-bar"')) {
    const utilityBar = `<div id="axiom-utility-bar" style="position:fixed;bottom:14px;right:14px;display:flex;gap:6px;background:rgba(15,23,42,.9);color:#fff;padding:6px 8px;border-radius:10px;box-shadow:0 6px 20px rgba(15,23,42,.2);z-index:999;font-family:system-ui,sans-serif;font-size:11px"><button type="button" onclick="window.print()" style="background:#334155;color:#fff;border:0;padding:5px 9px;border-radius:6px;cursor:pointer;font-weight:600">Print</button><button type="button" onclick="(function(){const b=new Blob([document.documentElement.outerHTML],{type:'text/html'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='axiom-app-snapshot.html';a.click();})()" style="background:#1D4ED8;color:#fff;border:0;padding:5px 9px;border-radius:6px;cursor:pointer;font-weight:600">Save HTML</button><button type="button" onclick="try{localStorage.clear();}catch(_){}location.reload();" style="background:#DC2626;color:#fff;border:0;padding:5px 9px;border-radius:6px;cursor:pointer;font-weight:600">Reset</button></div>`;
    updated = /<\/body>/i.test(updated) ? updated.replace(/<\/body>/i, `${utilityBar}\n</body>`) : `${updated}\n${utilityBar}`;
    changes.push('added a quick Print, Save HTML, and Reset bar');
  }

  if (/\b(mobile\s*polish|responsive|mobile\s*friendly)\b/i.test(lower)) {
    updated = injectStyleOverride(
      updated,
      'axiom-responsive-override',
      `@media (max-width:640px){body{padding:10px!important;}.app{padding:16px!important;}.row,.toolbar,.add-row,.task-form{flex-direction:column!important;grid-template-columns:1fr!important;}button{min-height:40px!important;}.cols,.kpis,.grid{grid-template-columns:1fr!important;}}`
    );
    changes.push('improved mobile responsiveness');
  }

  if (changes.length === 0) return null;

  const title = extractTitleFromHtml(updated, prompt);
  return {
    title,
    summary: `Updated "${title}" locally: ${changes.join(', ')}.`,
    html: updated,
    engineUsed: 'local',
  };
}

function buildPomodoroApp(): BuildGenerationResult {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pomodoro Focus Timer</title>
  <style>
    :root { --accent: #1D4ED8; --accent-hover: #1E40AF; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAFAFB; color: #0F172A; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .app { width: 100%; max-width: 480px; background: #fff; border: 1px solid #E4E7EC; border-radius: 12px; padding: 24px; }
    h1 { margin: 0 0 4px; font-size: 20px; font-weight: 700; }
    .sub { margin: 0 0 20px; font-size: 13px; color: #64748B; }
    .modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; background: #F4F5F7; padding: 4px; border-radius: 8px; margin-bottom: 24px; }
    .mode-btn { border: 0; background: transparent; padding: 8px; border-radius: 6px; font-size: 13px; font-weight: 600; color: #475569; cursor: pointer; }
    .mode-btn.active { background: #fff; color: #0F172A; box-shadow: 0 1px 2px rgba(15,23,42,.08); }
    .timer { text-align: center; font-size: 64px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.03em; margin: 12px 0 20px; }
    .controls { display: flex; gap: 10px; justify-content: center; margin-bottom: 24px; }
    button.primary { background: var(--accent); color: #fff; border: 0; padding: 10px 24px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
    button.primary:hover { background: var(--accent-hover); }
    button.ghost { background: #fff; color: #334155; border: 1px solid #E4E7EC; padding: 10px 18px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
    button.ghost:hover { background: #F8FAFC; }
    .tasks-head { display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 600; margin-bottom: 10px; border-top: 1px solid #E4E7EC; padding-top: 18px; }
    .task-form { display: flex; gap: 8px; margin-bottom: 12px; }
    .task-form input { flex: 1; padding: 9px 12px; border: 1px solid #E4E7EC; border-radius: 8px; font-size: 13px; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    li { display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; border: 1px solid #E4E7EC; border-radius: 8px; font-size: 13px; }
    li label { display: flex; align-items: center; gap: 8px; cursor: pointer; flex: 1; }
    li.done span { text-decoration: line-through; color: #94A3B8; }
    .del { border: 0; background: transparent; color: #94A3B8; cursor: pointer; font-size: 14px; }
    .del:hover { color: #DC2626; }
  </style>
</head>
<body>
  <div class="app">
    <h1>Pomodoro Focus Timer</h1>
    <p class="sub">Stay focused in clean work intervals with an integrated task list.</p>
    <div class="modes">
      <button class="mode-btn active" data-min="25">Focus 25m</button>
      <button class="mode-btn" data-min="5">Short 5m</button>
      <button class="mode-btn" data-min="15">Long 15m</button>
    </div>
    <div class="timer" id="display">25:00</div>
    <div class="controls">
      <button class="primary" id="toggleBtn">Start</button>
      <button class="ghost" id="resetBtn">Reset</button>
    </div>
    <div class="tasks-head">
      <span>Session Tasks</span>
      <span id="sessionsCount" class="sub" style="margin:0">0 completed</span>
    </div>
    <form class="task-form" id="taskForm">
      <input id="taskInput" placeholder="Add a focus task..." required />
      <button class="primary" type="submit" style="padding:9px 14px">Add</button>
    </form>
    <ul id="taskList"></ul>
  </div>
  <script>
    let baseSec = 25 * 60, remaining = baseSec, timerId = null, completedSessions = 0;
    const display = document.getElementById('display');
    const toggleBtn = document.getElementById('toggleBtn');
    const sessionsCount = document.getElementById('sessionsCount');
    const tasks = [
      { id: 1, text: 'Outline key deliverables', done: false },
      { id: 2, text: 'Deep work sprint (25 mins)', done: false }
    ];
    function fmt(s) {
      const m = String(Math.floor(s / 60)).padStart(2, '0');
      const sec = String(s % 60).padStart(2, '0');
      return m + ':' + sec;
    }
    function renderTimer() { display.textContent = fmt(remaining); }
    function stopTimer() {
      if (timerId) { clearInterval(timerId); timerId = null; }
      toggleBtn.textContent = 'Start';
    }
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        stopTimer();
        baseSec = Number(btn.dataset.min) * 60;
        remaining = baseSec;
        renderTimer();
      });
    });
    toggleBtn.addEventListener('click', () => {
      if (timerId) { stopTimer(); return; }
      toggleBtn.textContent = 'Pause';
      timerId = setInterval(() => {
        remaining--;
        renderTimer();
        if (remaining <= 0) {
          stopTimer();
          completedSessions++;
          sessionsCount.textContent = completedSessions + ' completed';
          remaining = baseSec;
          renderTimer();
        }
      }, 1000);
    });
    document.getElementById('resetBtn').addEventListener('click', () => {
      stopTimer();
      remaining = baseSec;
      renderTimer();
    });
    function renderTasks() {
      const ul = document.getElementById('taskList');
      ul.innerHTML = '';
      tasks.forEach(t => {
        const li = document.createElement('li');
        if (t.done) li.className = 'done';
        li.innerHTML = '<label><input type="checkbox" ' + (t.done ? 'checked' : '') + ' /><span></span></label><button class="del" title="Remove">×</button>';
        li.querySelector('span').textContent = t.text;
        li.querySelector('input').addEventListener('change', () => { t.done = !t.done; renderTasks(); });
        li.querySelector('.del').addEventListener('click', () => {
          const i = tasks.findIndex(x => x.id === t.id);
          if (i >= 0) tasks.splice(i, 1);
          renderTasks();
        });
        ul.appendChild(li);
      });
    }
    document.getElementById('taskForm').addEventListener('submit', e => {
      e.preventDefault();
      const inp = document.getElementById('taskInput');
      if (!inp.value.trim()) return;
      tasks.unshift({ id: Date.now(), text: inp.value.trim(), done: false });
      inp.value = '';
      renderTasks();
    });
    renderTimer();
    renderTasks();
  </script>
</body>
</html>`;
  return {
    title: 'Pomodoro Focus Timer',
    summary: 'Built a Pomodoro focus timer with 25/5/15 minute modes, session counter, and an interactive task checklist.',
    html,
    engineUsed: 'local',
  };
}

function buildSnakeGameApp(): BuildGenerationResult {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Arcade Snake Game</title>
  <style>
    :root { --accent: #1D4ED8; --accent-hover: #1E40AF; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0B1120; color: #F8FAFC; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .app { width: 100%; max-width: 440px; background: #111827; border: 1px solid #1F2937; border-radius: 14px; padding: 20px; text-align: center; }
    .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
    h1 { margin: 0; font-size: 18px; }
    .stats { font-family: ui-monospace, monospace; font-size: 13px; color: #94A3B8; }
    .stats strong { color: #38BDF8; }
    canvas { width: 100%; max-width: 380px; aspect-ratio: 1; background: #020617; border: 1px solid #1E293B; border-radius: 10px; display: block; margin: 0 auto 14px; }
    .controls { display: flex; gap: 8px; justify-content: center; margin-bottom: 12px; }
    button.primary { background: var(--accent); color: #fff; border: 0; padding: 9px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; font-size: 13px; }
    button.primary:hover { background: var(--accent-hover); }
    .dpad { display: grid; grid-template-columns: repeat(3, 44px); gap: 6px; justify-content: center; margin-top: 8px; }
    .dpad button { height: 38px; border: 1px solid #334155; background: #1E293B; color: #E2E8F0; border-radius: 8px; font-weight: 700; cursor: pointer; }
    .status { font-size: 12px; color: #94A3B8; min-height: 18px; margin-bottom: 8px; }
  </style>
</head>
<body>
  <div class="app">
    <div class="top">
      <h1>Arcade Snake</h1>
      <div class="stats">Score: <strong id="score">0</strong> · Best: <strong id="best">0</strong></div>
    </div>
    <canvas id="board" width="380" height="380"></canvas>
    <div class="status" id="status">Use Arrow keys or WASD to play.</div>
    <div class="controls">
      <button class="primary" id="startBtn">Restart Game</button>
    </div>
    <div class="dpad">
      <div></div><button data-dir="up">↑</button><div></div>
      <button data-dir="left">←</button><button data-dir="down">↓</button><button data-dir="right">→</button>
    </div>
  </div>
  <script>
    const canvas = document.getElementById('board');
    const ctx = canvas.getContext('2d');
    const grid = 19, size = canvas.width / grid;
    let snake, dir, nextDir, food, score, best = 0, alive, loop;
    const scoreEl = document.getElementById('score');
    const bestEl = document.getElementById('best');
    const statusEl = document.getElementById('status');

    function placeFood() {
      let pt;
      do {
        pt = { x: Math.floor(Math.random() * grid), y: Math.floor(Math.random() * grid) };
      } while (snake.some(s => s.x === pt.x && s.y === pt.y));
      return pt;
    }

    function init() {
      snake = [{ x: 9, y: 9 }, { x: 8, y: 9 }, { x: 7, y: 9 }];
      dir = { x: 1, y: 0 };
      nextDir = { x: 1, y: 0 };
      score = 0;
      alive = true;
      food = placeFood();
      scoreEl.textContent = '0';
      statusEl.textContent = 'Running — collect glowing apples!';
      if (loop) clearInterval(loop);
      loop = setInterval(tick, 115);
      draw();
    }

    function setDir(x, y) {
      if (dir.x === -x && dir.y === -y) return;
      nextDir = { x, y };
    }

    function tick() {
      if (!alive) return;
      dir = nextDir;
      const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= grid || head.y >= grid || snake.some(s => s.x === head.x && s.y === head.y)) {
        alive = false;
        statusEl.textContent = 'Game over! Click Restart Game or press Space.';
        clearInterval(loop);
        draw();
        return;
      }
      snake.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        score += 10;
        if (score > best) best = score;
        scoreEl.textContent = String(score);
        bestEl.textContent = String(best);
        food = placeFood();
      } else {
        snake.pop();
      }
      draw();
    }

    function draw() {
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = 'rgba(148,163,184,0.06)';
      for (let i = 0; i <= grid; i++) {
        ctx.beginPath(); ctx.moveTo(i * size, 0); ctx.lineTo(i * size, canvas.height); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * size); ctx.lineTo(canvas.width, i * size); ctx.stroke();
      }
      ctx.fillStyle = '#F43F5E';
      ctx.beginPath();
      ctx.arc(food.x * size + size / 2, food.y * size + size / 2, size * 0.38, 0, Math.PI * 2);
      ctx.fill();
      snake.forEach((seg, idx) => {
        ctx.fillStyle = idx === 0 ? '#38BDF8' : '#0EA5E9';
        ctx.fillRect(seg.x * size + 1.5, seg.y * size + 1.5, size - 3, size - 3);
      });
    }

    window.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' || e.key === 'w') { e.preventDefault(); setDir(0, -1); }
      else if (e.key === 'ArrowDown' || e.key === 's') { e.preventDefault(); setDir(0, 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'a') { e.preventDefault(); setDir(-1, 0); }
      else if (e.key === 'ArrowRight' || e.key === 'd') { e.preventDefault(); setDir(1, 0); }
      else if (e.key === ' ' && !alive) { e.preventDefault(); init(); }
    });
    document.querySelectorAll('.dpad button').forEach(b => {
      b.addEventListener('click', () => {
        const d = b.dataset.dir;
        if (d === 'up') setDir(0, -1);
        if (d === 'down') setDir(0, 1);
        if (d === 'left') setDir(-1, 0);
        if (d === 'right') setDir(1, 0);
      });
    });
    document.getElementById('startBtn').addEventListener('click', init);
    init();
  </script>
</body>
</html>`;
  return {
    title: 'Arcade Snake Game',
    summary: 'Built a playable Arcade Snake game with keyboard + on-screen controls, live score tracking, and instant restart.',
    html,
    engineUsed: 'local',
  };
}

function buildCalculatorApp(): BuildGenerationResult {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Scientific Calculator</title>
  <style>
    :root { --accent: #1D4ED8; --accent-hover: #1E40AF; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAFAFB; color: #0F172A; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .app { width: 100%; max-width: 360px; background: #fff; border: 1px solid #E4E7EC; border-radius: 14px; padding: 18px; }
    .screen { background: #F8FAFC; border: 1px solid #E4E7EC; border-radius: 10px; padding: 14px; text-align: right; margin-bottom: 14px; }
    .expr { font-size: 12px; color: #64748B; min-height: 18px; font-family: ui-monospace, monospace; word-break: break-all; }
    .val { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 4px; word-break: break-all; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    button { height: 48px; border: 1px solid #E4E7EC; background: #fff; color: #0F172A; border-radius: 8px; font-size: 15px; font-weight: 600; cursor: pointer; }
    button:hover { background: #F4F5F7; }
    button.op { background: #EFF6FF; color: #1D4ED8; border-color: #BFDBFE; }
    button.primary { background: var(--accent); color: #fff; border-color: var(--accent); grid-column: span 2; }
    button.primary:hover { background: var(--accent-hover); }
  </style>
</head>
<body>
  <div class="app">
    <div class="screen">
      <div class="expr" id="expr"></div>
      <div class="val" id="val">0</div>
    </div>
    <div class="grid" id="keys"></div>
  </div>
  <script>
    const keys = [
      ['C','op'],['⌫','op'],['√','op'],['/','op'],
      ['7',''],['8',''],['9',''],['*','op'],
      ['4',''],['5',''],['6',''],['-','op'],
      ['1',''],['2',''],['3',''],['+','op'],
      ['0',''],['.',''],['=','primary']
    ];
    let current = '0', expr = '';
    const exprEl = document.getElementById('expr');
    const valEl = document.getElementById('val');
    function update() { exprEl.textContent = expr; valEl.textContent = current; }
    function safeCompute(str) {
      if (!/^[0-9.+\\-*/()\\s]+$/.test(str)) return 'Error';
      try {
        const res = Function('"use strict"; return (' + str + ')')();
        return Number.isFinite(res) ? String(Number(res.toFixed(8))) : 'Error';
      } catch { return 'Error'; }
    }
    function press(k) {
      if (k === 'C') { current = '0'; expr = ''; update(); return; }
      if (k === '⌫') { current = current.length > 1 ? current.slice(0, -1) : '0'; update(); return; }
      if (k === '√') {
        const n = Number(current);
        current = n >= 0 ? String(Number(Math.sqrt(n).toFixed(8))) : 'Error';
        update(); return;
      }
      if (k === '=') {
        const full = expr + current;
        current = safeCompute(full);
        expr = '';
        update(); return;
      }
      if ('+-*/'.includes(k)) {
        expr = expr + current + ' ' + k + ' ';
        current = '0';
        update(); return;
      }
      if (current === '0' && k !== '.') current = k;
      else if (k === '.' && current.includes('.')) return;
      else current += k;
      update();
    }
    const grid = document.getElementById('keys');
    keys.forEach(([label, cls]) => {
      const b = document.createElement('button');
      b.textContent = label;
      if (cls) b.className = cls;
      b.addEventListener('click', () => press(label));
      grid.appendChild(b);
    });
    update();
  </script>
</body>
</html>`;
  return {
    title: 'Scientific Calculator',
    summary: 'Built a responsive calculator with chained operations, square root, backspace, and live expression display.',
    html,
    engineUsed: 'local',
  };
}

function buildHabitTrackerApp(prompt: string): BuildGenerationResult {
  const title = extractTitleFromHtml('', prompt) || 'Personal Habit Tracker';
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { --accent: #1D4ED8; --accent-hover: #1E40AF; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAFAFB; color: #0F172A; padding: 28px 20px; }
    .app { max-width: 680px; margin: 0 auto; background: #fff; border: 1px solid #E4E7EC; border-radius: 12px; padding: 24px; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    .sub { margin: 0 0 20px; font-size: 13px; color: #64748B; }
    .add-row { display: flex; gap: 8px; margin-bottom: 18px; }
    .add-row input { flex: 1; padding: 10px 12px; border: 1px solid #E4E7EC; border-radius: 8px; font-size: 14px; }
    button.primary { background: var(--accent); color: #fff; border: 0; padding: 10px 16px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
    button.primary:hover { background: var(--accent-hover); }
    .bar-wrap { margin-bottom: 18px; }
    .bar-meta { display: flex; justify-content: space-between; font-size: 12px; color: #475569; margin-bottom: 6px; font-variant-numeric: tabular-nums; }
    .bar { height: 8px; background: #E2E8F0; border-radius: 999px; overflow: hidden; }
    .bar-fill { height: 100%; background: var(--accent); transition: width .2s ease; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 10px 6px; border-bottom: 1px solid #E4E7EC; text-align: center; }
    th:first-child, td:first-child { text-align: left; font-weight: 500; }
    .cell-btn { width: 28px; height: 28px; border-radius: 6px; border: 1px solid #CBD5E1; background: #fff; cursor: pointer; font-weight: 700; color: #fff; }
    .cell-btn.on { background: var(--accent); border-color: var(--accent); }
  </style>
</head>
<body>
  <div class="app">
    <h1>${escapeHtml(title)}</h1>
    <p class="sub">Check off daily habits across the week and track your completion rate.</p>
    <form class="add-row" id="form">
      <input id="inp" placeholder="Add a new daily habit..." required />
      <button class="primary" type="submit">Add Habit</button>
    </form>
    <div class="bar-wrap">
      <div class="bar-meta"><span>Weekly Completion</span><strong id="pct">0%</strong></div>
      <div class="bar"><div class="bar-fill" id="fill" style="width:0%"></div></div>
    </div>
    <table>
      <thead><tr><th>Habit</th><th>M</th><th>T</th><th>W</th><th>T</th><th>F</th><th>S</th><th>S</th></tr></thead>
      <tbody id="body"></tbody>
    </table>
  </div>
  <script>
    const habits = [
      { name: 'Morning 20m walk', days: [true, true, false, true, false, false, false] },
      { name: 'Read 15 pages', days: [true, true, true, false, false, false, false] },
      { name: 'Drink 2L water', days: [true, false, true, true, false, false, false] }
    ];
    function render() {
      const tbody = document.getElementById('body');
      tbody.innerHTML = '';
      let done = 0, total = habits.length * 7;
      habits.forEach((h) => {
        const tr = document.createElement('tr');
        const nameTd = document.createElement('td');
        nameTd.textContent = h.name;
        tr.appendChild(nameTd);
        h.days.forEach((checked, dIdx) => {
          if (checked) done++;
          const td = document.createElement('td');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cell-btn' + (checked ? ' on' : '');
          btn.textContent = checked ? '✓' : '';
          btn.addEventListener('click', () => { h.days[dIdx] = !h.days[dIdx]; render(); });
          td.appendChild(btn);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      const pct = total ? Math.round((done / total) * 100) : 0;
      document.getElementById('pct').textContent = pct + '% (' + done + '/' + total + ')';
      document.getElementById('fill').style.width = pct + '%';
    }
    document.getElementById('form').addEventListener('submit', e => {
      e.preventDefault();
      const inp = document.getElementById('inp');
      if (!inp.value.trim()) return;
      habits.push({ name: inp.value.trim(), days: [false,false,false,false,false,false,false] });
      inp.value = '';
      render();
    });
    render();
  </script>
</body>
</html>`;
  return {
    title,
    summary: `Built "${title}" with a 7-day interactive grid, custom habit creation, and real-time weekly completion bar.`,
    html,
    engineUsed: 'local',
  };
}

function buildGenericInteractiveApp(prompt: string): BuildGenerationResult {
  const title = extractTitleFromHtml('', prompt) || 'Interactive Workspace';
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { --accent: #1D4ED8; --accent-hover: #1E40AF; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAFAFB; color: #0F172A; padding: 28px 18px; min-height: 100vh; }
    .app { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #E4E7EC; border-radius: 14px; padding: 24px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    h1 { margin: 0 0 4px; font-size: 22px; letter-spacing: -0.02em; }
    .sub { margin: 0; font-size: 13px; color: #64748B; line-height: 1.5; max-width: 540px; }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
    @media (max-width: 560px) { .kpis { grid-template-columns: 1fr; } }
    .kpi { border: 1px solid #E4E7EC; border-radius: 10px; padding: 12px 14px; background: #FAFAFB; }
    .kpi span { display: block; font-size: 11px; color: #64748B; text-transform: uppercase; letter-spacing: .04em; }
    .kpi strong { font-size: 22px; font-variant-numeric: tabular-nums; }
    .row { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
    input, select { padding: 9px 12px; border: 1px solid #E4E7EC; border-radius: 8px; font-size: 13px; background: #fff; color: #0F172A; }
    .grow { flex: 1; min-width: 180px; }
    button.primary { background: var(--accent); color: #fff; border: 0; padding: 9px 16px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
    button.primary:hover { background: var(--accent-hover); }
    button.ghost { background: #fff; color: #334155; border: 1px solid #E4E7EC; padding: 7px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; }
    button.ghost.active { background: #EFF6FF; border-color: #BFDBFE; color: var(--accent); }
    .filters { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
    .card { border: 1px solid #E4E7EC; border-radius: 10px; padding: 14px; background: #FAFAFB; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; }
    .card h3 { margin: 0; font-size: 14px; line-height: 1.35; }
    .card.done h3 { text-decoration: line-through; color: #94A3B8; }
    .card-foot { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: #64748B; }
    .badge { padding: 2px 7px; border-radius: 999px; font-weight: 700; font-size: 10px; text-transform: uppercase; background: #EFF6FF; color: var(--accent); }
    .badge.Priority { background: #FEF3C7; color: #92400E; }
    .badge.Done { background: #DCFCE7; color: #166534; }
    .acts { display: flex; gap: 6px; }
    .acts button { border: 0; background: transparent; color: #64748B; cursor: pointer; font-size: 12px; font-weight: 600; padding: 2px 4px; }
    .acts button.del:hover { color: #DC2626; }
  </style>
</head>
<body>
  <div class="app">
    <div class="head">
      <div>
        <h1>${escapeHtml(title)}</h1>
        <p class="sub">Interactive workspace for: “${escapeHtml(prompt)}”. All items auto-save locally.</p>
      </div>
      <div style="display:flex;gap:6px">
        <button class="ghost" id="exportBtn" type="button">Export JSON</button>
        <button class="ghost" id="resetBtn" type="button">Reset</button>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>Total Items</span><strong id="kTotal">0</strong></div>
      <div class="kpi"><span>Priority</span><strong id="kPrio">0</strong></div>
      <div class="kpi"><span>Completed</span><strong id="kDone">0%</strong></div>
    </div>
    <form class="row" id="form">
      <input id="itemInput" class="grow" placeholder="Add an entry..." required />
      <select id="statusSelect">
        <option value="Active">Active</option>
        <option value="Priority">Priority</option>
        <option value="Done">Done</option>
      </select>
      <button class="primary" type="submit">Add Item</button>
    </form>
    <div class="filters">
      <div class="chips" id="chips"></div>
      <input id="search" type="search" placeholder="Search items..." style="width:200px" />
    </div>
    <div class="grid" id="list"></div>
  </div>
  <script>
    const KEY = 'axiom_generic_ws_' + ${JSON.stringify(title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24))};
    const defaults = [
      { id: 1, title: 'Core milestone planned', status: 'Priority' },
      { id: 2, title: 'Interactive workspace ready', status: 'Active' },
      { id: 3, title: 'Local auto-save enabled', status: 'Done' }
    ];
    let items = (() => {
      try { const r = localStorage.getItem(KEY); if (r) return JSON.parse(r); } catch {}
      return defaults.slice();
    })();
    let filter = 'All';
    function save() { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch {} }
    function render() {
      const q = document.getElementById('search').value.trim().toLowerCase();
      document.getElementById('kTotal').textContent = items.length;
      document.getElementById('kPrio').textContent = items.filter(i => i.status === 'Priority').length;
      const done = items.filter(i => i.status === 'Done').length;
      document.getElementById('kDone').textContent = items.length ? Math.round((done / items.length) * 100) + '%' : '0%';
      const chips = document.getElementById('chips');
      chips.innerHTML = '';
      ['All', 'Active', 'Priority', 'Done'].forEach(f => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ghost' + (filter === f ? ' active' : '');
        b.textContent = f; b.onclick = () => { filter = f; render(); };
        chips.appendChild(b);
      });
      const box = document.getElementById('list');
      box.innerHTML = '';
      const visible = items.filter(i => (filter === 'All' || i.status === filter) && (!q || i.title.toLowerCase().includes(q)));
      if (!visible.length) {
        box.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:24px;font-size:13px;color:#64748B;border:1px dashed #E4E7EC;border-radius:10px">No matching items. Add one above or adjust filters.</div>';
        return;
      }
      visible.forEach(item => {
        const el = document.createElement('div');
        el.className = 'card' + (item.status === 'Done' ? ' done' : '');
        const h = document.createElement('h3'); h.textContent = item.title;
        const foot = document.createElement('div'); foot.className = 'card-foot';
        const badge = document.createElement('span'); badge.className = 'badge ' + item.status; badge.textContent = item.status;
        const acts = document.createElement('div'); acts.className = 'acts';
        const tog = document.createElement('button'); tog.type = 'button'; tog.textContent = item.status === 'Done' ? 'Reopen' : 'Done';
        tog.onclick = () => { item.status = item.status === 'Done' ? 'Active' : 'Done'; save(); render(); };
        const del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = '×';
        del.onclick = () => { items = items.filter(x => x.id !== item.id); save(); render(); };
        acts.append(tog, del);
        foot.append(badge, acts);
        el.append(h, foot);
        box.appendChild(el);
      });
    }
    document.getElementById('form').onsubmit = e => {
      e.preventDefault();
      const inp = document.getElementById('itemInput');
      if (!inp.value.trim()) return;
      items.unshift({ id: Date.now(), title: inp.value.trim(), status: document.getElementById('statusSelect').value });
      inp.value = ''; save(); render();
    };
    document.getElementById('search').oninput = render;
    document.getElementById('exportBtn').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' }));
      a.download = 'workspace-export.json'; a.click();
    };
    document.getElementById('resetBtn').onclick = () => { items = defaults.slice(); save(); render(); };
    render();
  </script>
</body>
</html>`;
  return {
    title,
    summary: `Built "${title}" with live KPIs, search, status filters, local auto-save, and JSON export. Try Free Cloud for fully custom layouts.`,
    html,
    engineUsed: 'local',
  };
}

/**
 * Generates or iterates on a working interactive HTML5 web app locally with zero external API calls.
 */
export function buildLocalInteractiveApp(
  prompt: string,
  currentCode?: string
): BuildGenerationResult {
  if (currentCode && currentCode.trim().length > 40) {
    const edited = tryApplyLocalIterativeEdit(prompt, currentCode);
    if (edited) return edited;
  }

  const lower = prompt.toLowerCase();
  const derivedTitle = extractTitleFromHtml('', prompt);

  if (/\b(pomodoro|timer|stopwatch|countdown|focus)\b/.test(lower)) {
    return buildPomodoroApp();
  }
  if (/\b(tic\s*-?\s*tac\s*-?\s*toe|noughts)\b/.test(lower)) {
    return buildTicTacToeApp(derivedTitle || 'Tic-Tac-Toe Arena');
  }
  if (/\b(snake|arcade|game)\b/.test(lower)) {
    return buildSnakeGameApp();
  }
  if (/\b(calc|calculator|math)\b/.test(lower)) {
    return buildCalculatorApp();
  }
  if (/\b(kanban|scrum|sprint\s*board|project\s*board|columns?)\b/.test(lower)) {
    return buildKanbanBoardApp(derivedTitle || 'Kanban Task Board');
  }
  if (/\b(budget|expense|finance|money|spending|invoice|ledger)\b/.test(lower)) {
    return buildBudgetTrackerApp(derivedTitle || 'Budget & Expense Tracker');
  }
  if (/\b(markdown|notes?|journal|writing\s*app|editor)\b/.test(lower)) {
    return buildMarkdownNotesApp(derivedTitle || 'Markdown Notes Studio');
  }
  if (/\b(flashcard|quiz|study|trivia|deck)\b/.test(lower)) {
    return buildFlashcardsApp(derivedTitle || 'Study Flashcards');
  }
  if (/\b(password|uuid|base64|json\s*format|dev\s*tool|toolkit)\b/.test(lower)) {
    return buildDevToolkitApp(derivedTitle || 'Dev & Password Toolkit');
  }
  if (/\b(draw|sketch|paint|whiteboard|doodle|canvas\s*app)\b/.test(lower)) {
    return buildSketchpadApp(derivedTitle || 'Sketchpad Canvas');
  }
  if (/\b(drum|beat|music|synth|sequencer|audio|piano)\b/.test(lower)) {
    return buildBeatMakerApp(derivedTitle || 'Beat Maker Drum Pad');
  }
  if (/\b(habit|todo|task|tracker|checklist|planner)\b/.test(lower)) {
    return buildHabitTrackerApp(prompt);
  }
  return buildGenericInteractiveApp(prompt);
}
