/**
 * Additional zero-dependency interactive HTML5 app templates for Axiom Build Mode Local Engine.
 */

export interface ExtraBuildTemplate {
  title: string;
  summary: string;
  html: string;
  engineUsed: 'local';
}

const BASE_CSS = `
  :root { --accent: #1D4ED8; --accent-hover: #1E40AF; --bg: #FAFAFB; --surface: #FFFFFF; --border: #E4E7EC; --ink: #0F172A; --muted: #64748B; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--ink); padding: 24px 16px; min-height: 100vh; }
  .app { max-width: 820px; margin: 0 auto; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 22px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
  h1 { margin: 0 0 4px; font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
  .sub { margin: 0 0 18px; font-size: 13px; color: var(--muted); }
  button.primary { background: var(--accent); color: #fff; border: 0; padding: 9px 15px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
  button.primary:hover { background: var(--accent-hover); }
  button.ghost { background: var(--surface); color: #334155; border: 1px solid var(--border); padding: 8px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; }
  button.ghost:hover { background: #F4F5F7; }
  input, select, textarea { border: 1px solid var(--border); border-radius: 8px; padding: 9px 12px; font-size: 13px; font-family: inherit; color: var(--ink); background: #fff; }
  input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); }
`;

export function buildKanbanBoardApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  .app { max-width: 980px; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .toolbar input[type=text] { flex: 1; min-width: 180px; }
  .cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  @media (max-width: 720px) { .cols { grid-template-columns: 1fr; } }
  .col { background: #F8FAFC; border: 1px solid var(--border); border-radius: 10px; padding: 12px; min-height: 300px; display: flex; flex-direction: column; gap: 8px; }
  .col-head { display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #334155; margin-bottom: 4px; }
  .count { background: #E2E8F0; color: #0F172A; padding: 1px 7px; border-radius: 999px; font-size: 11px; }
  .card { background: #fff; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .card-title { font-size: 13px; font-weight: 600; line-height: 1.35; }
  .card-foot { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .tag { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; text-transform: uppercase; }
  .tag.High { background: #FEE2E2; color: #991B1B; }
  .tag.Medium { background: #FEF3C7; color: #92400E; }
  .tag.Low { background: #DCFCE7; color: #166534; }
  .acts { display: flex; gap: 4px; }
  .acts button { border: 1px solid var(--border); background: #FAFAFB; color: #334155; border-radius: 5px; padding: 2px 6px; font-size: 11px; cursor: pointer; }
  .acts button:hover { background: #EFF6FF; color: var(--accent); border-color: #BFDBFE; }
  .acts button.del:hover { background: #FEF2F2; color: #DC2626; border-color: #FECACA; }
</style></head><body>
<div class="app">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
    <div><h1>${title}</h1><p class="sub">Organize tasks across To Do, In Progress, and Done. Automatically saved locally.</p></div>
    <input id="search" type="search" placeholder="Filter tasks..." style="width:200px" />
  </div>
  <form class="toolbar" id="addForm">
    <input id="taskInput" type="text" placeholder="Add a new card..." required />
    <select id="prio"><option value="High">High</option><option value="Medium" selected>Medium</option><option value="Low">Low</option></select>
    <button class="primary" type="submit">Add Task</button>
  </form>
  <div class="cols" id="board"></div>
</div>
<script>
  const KEY = 'axiom_kanban_v1';
  const COLS = [{ id: 'todo', label: 'To Do' }, { id: 'doing', label: 'In Progress' }, { id: 'done', label: 'Done' }];
  let cards = (() => {
    try { const r = localStorage.getItem(KEY); if (r) return JSON.parse(r); } catch {}
    return [
      { id: 1, title: 'Define core product milestones', prio: 'High', col: 'todo' },
      { id: 2, title: 'Design responsive dashboard layout', prio: 'Medium', col: 'doing' },
      { id: 3, title: 'Verify local persistence layer', prio: 'Low', col: 'done' }
    ];
  })();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cards)); } catch {} }
  function render() {
    const q = document.getElementById('search').value.trim().toLowerCase();
    const board = document.getElementById('board');
    board.innerHTML = '';
    COLS.forEach((col, cIdx) => {
      const items = cards.filter(c => c.col === col.id && (!q || c.title.toLowerCase().includes(q)));
      const colEl = document.createElement('div');
      colEl.className = 'col';
      colEl.innerHTML = '<div class="col-head"><span>' + col.label + '</span><span class="count">' + items.length + '</span></div>';
      items.forEach(c => {
        const card = document.createElement('div');
        card.className = 'card';
        const titleEl = document.createElement('div');
        titleEl.className = 'card-title';
        titleEl.textContent = c.title;
        const foot = document.createElement('div');
        foot.className = 'card-foot';
        const tag = document.createElement('span');
        tag.className = 'tag ' + c.prio;
        tag.textContent = c.prio;
        const acts = document.createElement('div');
        acts.className = 'acts';
        if (cIdx > 0) {
          const prev = document.createElement('button');
          prev.textContent = '←';
          prev.title = 'Move left';
          prev.onclick = () => { c.col = COLS[cIdx - 1].id; save(); render(); };
          acts.appendChild(prev);
        }
        if (cIdx < COLS.length - 1) {
          const next = document.createElement('button');
          next.textContent = '→';
          next.title = 'Move right';
          next.onclick = () => { c.col = COLS[cIdx + 1].id; save(); render(); };
          acts.appendChild(next);
        }
        const del = document.createElement('button');
        del.className = 'del';
        del.textContent = '×';
        del.title = 'Delete';
        del.onclick = () => { cards = cards.filter(x => x.id !== c.id); save(); render(); };
        acts.appendChild(del);
        foot.append(tag, acts);
        card.append(titleEl, foot);
        colEl.appendChild(card);
      });
      board.appendChild(colEl);
    });
  }
  document.getElementById('addForm').onsubmit = e => {
    e.preventDefault();
    const inp = document.getElementById('taskInput');
    if (!inp.value.trim()) return;
    cards.unshift({ id: Date.now(), title: inp.value.trim(), prio: document.getElementById('prio').value, col: 'todo' });
    inp.value = '';
    save(); render();
  };
  document.getElementById('search').oninput = render;
  render();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" — a 3-column Kanban board with priority tags, search filtering, move controls, and local auto-save.`,
    html,
    engineUsed: 'local',
  };
}

export function buildBudgetTrackerApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 18px; }
  @media (max-width: 560px) { .kpis { grid-template-columns: 1fr; } }
  .kpi { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: #FAFAFB; }
  .kpi span { display: block; font-size: 11px; color: var(--muted); margin-bottom: 4px; text-transform: uppercase; letter-spacing: .04em; }
  .kpi strong { font-size: 22px; font-variant-numeric: tabular-nums; }
  .kpi.inc strong { color: #059669; } .kpi.exp strong { color: #DC2626; }
  .row { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr auto; gap: 8px; margin-bottom: 18px; }
  @media (max-width: 680px) { .row { grid-template-columns: 1fr 1fr; } }
  .chart { display: grid; gap: 8px; margin-bottom: 18px; padding: 14px; border: 1px solid var(--border); border-radius: 10px; background: #FAFAFB; }
  .bar-row { display: grid; grid-template-columns: 110px 1fr 72px; align-items: center; gap: 10px; font-size: 12px; }
  .track { height: 10px; background: #E2E8F0; border-radius: 999px; overflow: hidden; }
  .fill { height: 100%; background: var(--accent); border-radius: 999px; transition: width .2s ease; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 9px 8px; border-bottom: 1px solid var(--border); text-align: left; }
  th:nth-child(4), td:nth-child(4), th:last-child, td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
</style></head><body>
<div class="app">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px">
    <h1>${title}</h1>
    <button class="ghost" id="exportBtn" type="button">Export CSV</button>
  </div>
  <p class="sub">Track income, expenses, and category spending with live balance totals saved in your browser.</p>
  <div class="kpis">
    <div class="kpi"><span>Balance</span><strong id="kBal">$0.00</strong></div>
    <div class="kpi inc"><span>Income</span><strong id="kInc">$0.00</strong></div>
    <div class="kpi exp"><span>Expenses</span><strong id="kExp">$0.00</strong></div>
  </div>
  <form class="row" id="form">
    <input id="desc" placeholder="Description (e.g. Groceries)" required />
    <input id="amt" type="number" step="0.01" min="0.01" placeholder="Amount" required />
    <select id="type"><option value="expense">Expense</option><option value="income">Income</option></select>
    <select id="cat"><option>Housing</option><option>Food</option><option>Transport</option><option>Software</option><option>Salary</option><option>Other</option></select>
    <button class="primary" type="submit">Add</button>
  </form>
  <div class="chart" id="chart"></div>
  <table>
    <thead><tr><th>Description</th><th>Category</th><th>Type</th><th>Amount</th><th></th></tr></thead>
    <tbody id="tbody"></tbody>
  </table>
</div>
<script>
  const KEY = 'axiom_budget_v1';
  let entries = (() => {
    try { const r = localStorage.getItem(KEY); if (r) return JSON.parse(r); } catch {}
    return [
      { id: 1, desc: 'Monthly Salary', amt: 4200, type: 'income', cat: 'Salary' },
      { id: 2, desc: 'Apartment Rent', amt: 1450, type: 'expense', cat: 'Housing' },
      { id: 3, desc: 'Groceries & Produce', amt: 280, type: 'expense', cat: 'Food' },
      { id: 4, desc: 'Transit Pass', amt: 95, type: 'expense', cat: 'Transport' }
    ];
  })();
  const money = n => '$' + Number(n).toFixed(2);
  function save() { try { localStorage.setItem(KEY, JSON.stringify(entries)); } catch {} }
  function render() {
    let inc = 0, exp = 0;
    const catTotals = {};
    entries.forEach(e => {
      if (e.type === 'income') inc += e.amt;
      else { exp += e.amt; catTotals[e.cat] = (catTotals[e.cat] || 0) + e.amt; }
    });
    document.getElementById('kBal').textContent = money(inc - exp);
    document.getElementById('kInc').textContent = money(inc);
    document.getElementById('kExp').textContent = money(exp);

    const chart = document.getElementById('chart');
    chart.innerHTML = '<div style="font-size:12px;font-weight:700;color:#334155">Expense Breakdown</div>';
    const cats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
    if (cats.length === 0) {
      chart.innerHTML += '<div style="font-size:12px;color:#64748B">Add an expense to see category bars.</div>';
    } else {
      cats.forEach(([cat, total]) => {
        const pct = exp > 0 ? Math.round((total / exp) * 100) : 0;
        const row = document.createElement('div');
        row.className = 'bar-row';
        row.innerHTML = '<span></span><div class="track"><div class="fill" style="width:' + pct + '%"></div></div><strong style="text-align:right"></strong>';
        row.querySelector('span').textContent = cat;
        row.querySelector('strong').textContent = money(total);
        chart.appendChild(row);
      });
    }

    const tbody = document.getElementById('tbody');
    tbody.innerHTML = '';
    entries.forEach(e => {
      const tr = document.createElement('tr');
      const d = document.createElement('td'); d.textContent = e.desc;
      const c = document.createElement('td'); c.textContent = e.cat;
      const t = document.createElement('td'); t.textContent = e.type;
      const a = document.createElement('td'); a.textContent = (e.type === 'expense' ? '-' : '+') + money(e.amt);
      a.style.color = e.type === 'expense' ? '#DC2626' : '#059669'; a.style.fontWeight = '600';
      const x = document.createElement('td');
      const b = document.createElement('button'); b.className = 'ghost'; b.textContent = '×'; b.style.padding = '3px 8px';
      b.onclick = () => { entries = entries.filter(item => item.id !== e.id); save(); render(); };
      x.appendChild(b);
      tr.append(d, c, t, a, x);
      tbody.appendChild(tr);
    });
  }
  document.getElementById('form').onsubmit = e => {
    e.preventDefault();
    const desc = document.getElementById('desc').value.trim();
    const amt = Number(document.getElementById('amt').value);
    if (!desc || !(amt > 0)) return;
    entries.unshift({ id: Date.now(), desc, amt, type: document.getElementById('type').value, cat: document.getElementById('cat').value });
    document.getElementById('desc').value = '';
    document.getElementById('amt').value = '';
    save(); render();
  };
  document.getElementById('exportBtn').onclick = () => {
    const csv = ['Description,Category,Type,Amount', ...entries.map(e => '"' + e.desc.replace(/"/g, '""') + '",' + e.cat + ',' + e.type + ',' + e.amt)].join('\\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'budget-export.csv';
    a.click();
  };
  render();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" with live balance KPIs, category expense bar chart, local storage persistence, and CSV export.`,
    html,
    engineUsed: 'local',
  };
}

export function buildMarkdownNotesApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  body { padding: 16px; }
  .shell { max-width: 1020px; margin: 0 auto; display: grid; grid-template-columns: 220px 1fr; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: #fff; min-height: calc(100vh - 32px); }
  @media (max-width: 720px) { .shell { grid-template-columns: 1fr; } }
  .side { border-right: 1px solid var(--border); background: #FAFAFB; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .note-btn { text-align: left; border: 1px solid transparent; background: transparent; padding: 8px 10px; border-radius: 7px; cursor: pointer; font-size: 12px; font-weight: 600; color: #334155; }
  .note-btn.active { background: #fff; border-color: var(--border); color: var(--accent); }
  .main { display: flex; flex-direction: column; }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
  .split { flex: 1; display: grid; grid-template-columns: 1fr 1fr; min-height: 360px; }
  @media (max-width: 720px) { .split { grid-template-columns: 1fr; } }
  textarea { border: 0; border-right: 1px solid var(--border); border-radius: 0; padding: 16px; font-family: ui-monospace, monospace; font-size: 13px; line-height: 1.6; resize: none; }
  .preview { padding: 16px 20px; font-size: 14px; line-height: 1.65; overflow-y: auto; }
  .preview h1,.preview h2,.preview h3 { margin: 0 0 8px; }
  .preview code { background: #F1F5F9; padding: 2px 5px; border-radius: 4px; font-size: 12px; }
  .preview pre { background: #0F172A; color: #E2E8F0; padding: 12px; border-radius: 8px; overflow-x: auto; }
</style></head><body>
<div class="shell">
  <aside class="side">
    <strong style="font-size:14px">${title}</strong>
    <button class="primary" id="newBtn" type="button">+ New Note</button>
    <div id="noteList" style="display:grid;gap:4px"></div>
  </aside>
  <main class="main">
    <div class="top">
      <input id="titleInp" style="flex:1;font-weight:600" placeholder="Note title..." />
      <span id="meta" style="font-size:11px;color:#64748B;white-space:nowrap">0 words</span>
      <button class="ghost" id="dlBtn" type="button">Download .md</button>
      <button class="ghost" id="delBtn" type="button">Delete</button>
    </div>
    <div class="split">
      <textarea id="editor" placeholder="Write Markdown here..."></textarea>
      <div class="preview" id="preview"></div>
    </div>
  </main>
</div>
<script>
  const KEY = 'axiom_notes_v1';
  let notes = (() => {
    try { const r = localStorage.getItem(KEY); if (r) return JSON.parse(r); } catch {}
    return [{ id: 1, title: 'Welcome Note', body: '# Hello World\\n\\nWrite **bold**, *italic*, or \`inline code\`.\\n\\n- Fast local auto-save\\n- Live split preview\\n- Download as Markdown' }];
  })();
  let activeId = notes[0]?.id || 1;
  function save() { try { localStorage.setItem(KEY, JSON.stringify(notes)); } catch {} }
  function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function md(src) {
    return esc(src)
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
      .replace(/\\*(.+?)\\*/g, '<em>$1</em>')
      .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
      .replace(/^- (.+)$/gm, '<li>$1</li>')
      .replace(/(<li>.*<\\/li>\\n?)+/g, m => '<ul>' + m + '</ul>')
      .replace(/\\n{2,}/g, '<br><br>');
  }
  function renderList() {
    const box = document.getElementById('noteList');
    box.innerHTML = '';
    notes.forEach(n => {
      const b = document.createElement('button');
      b.className = 'note-btn' + (n.id === activeId ? ' active' : '');
      b.textContent = n.title || 'Untitled';
      b.onclick = () => { activeId = n.id; loadActive(); renderList(); };
      box.appendChild(b);
    });
  }
  function loadActive() {
    const cur = notes.find(n => n.id === activeId) || notes[0];
    if (!cur) return;
    activeId = cur.id;
    document.getElementById('titleInp').value = cur.title;
    document.getElementById('editor').value = cur.body;
    updatePreview();
  }
  function updatePreview() {
    const body = document.getElementById('editor').value;
    document.getElementById('preview').innerHTML = md(body);
    const words = body.trim() ? body.trim().split(/\\s+/).length : 0;
    document.getElementById('meta').textContent = words + ' words';
  }
  document.getElementById('editor').oninput = e => {
    const cur = notes.find(n => n.id === activeId);
    if (cur) { cur.body = e.target.value; save(); }
    updatePreview();
  };
  document.getElementById('titleInp').oninput = e => {
    const cur = notes.find(n => n.id === activeId);
    if (cur) { cur.title = e.target.value; save(); renderList(); }
  };
  document.getElementById('newBtn').onclick = () => {
    const n = { id: Date.now(), title: 'Untitled Note', body: '# New Note\\n\\nStart writing...' };
    notes.unshift(n); activeId = n.id; save(); renderList(); loadActive();
  };
  document.getElementById('delBtn').onclick = () => {
    if (notes.length <= 1) return;
    notes = notes.filter(n => n.id !== activeId); activeId = notes[0].id; save(); renderList(); loadActive();
  };
  document.getElementById('dlBtn').onclick = () => {
    const cur = notes.find(n => n.id === activeId); if (!cur) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([cur.body], { type: 'text/markdown' }));
    a.download = (cur.title || 'note').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.md';
    a.click();
  };
  renderList(); loadActive();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" — a split-pane Markdown editor with multiple saved notes, word counter, live preview, and .md export.`,
    html,
    engineUsed: 'local',
  };
}

export function buildFlashcardsApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  .app { max-width: 620px; text-align: center; }
  .card { min-height: 210px; border: 1px solid var(--border); border-radius: 14px; background: #F8FAFC; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 28px; cursor: pointer; margin: 16px 0; transition: transform .15s ease, border-color .15s ease; }
  .card:hover { border-color: var(--accent); transform: translateY(-2px); }
  .side-label { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--accent); margin-bottom: 10px; }
  .face { font-size: 20px; font-weight: 600; line-height: 1.4; }
  .nav { display: flex; justify-content: center; gap: 8px; margin-bottom: 20px; }
  form { display: grid; gap: 8px; text-align: left; border-top: 1px solid var(--border); padding-top: 16px; }
</style></head><body>
<div class="app">
  <h1>${title}</h1>
  <p class="sub" id="progress">Card 1 of 4 · Click card to flip</p>
  <div class="card" id="card">
    <div class="side-label" id="label">Question</div>
    <div class="face" id="face"></div>
  </div>
  <div class="nav">
    <button class="ghost" id="prev">← Prev</button>
    <button class="primary" id="flip">Flip Card</button>
    <button class="ghost" id="next">Next →</button>
  </div>
  <form id="addForm">
    <strong style="font-size:13px">Add Custom Flashcard</strong>
    <input id="q" placeholder="Front / Question..." required />
    <input id="a" placeholder="Back / Answer..." required />
    <button class="primary" type="submit">Add to Deck</button>
  </form>
</div>
<script>
  const KEY = 'axiom_flashcards_v1';
  let deck = (() => {
    try { const r = localStorage.getItem(KEY); if (r) return JSON.parse(r); } catch {}
    return [
      { q: 'What HTTP status code means "Created"?', a: '201 Created' },
      { q: 'What is the time complexity of binary search?', a: 'O(log n)' },
      { q: 'Which CSS property enables grid columns?', a: 'grid-template-columns' },
      { q: 'What does REST stand for?', a: 'Representational State Transfer' }
    ];
  })();
  let idx = 0, flipped = false;
  function render() {
    const c = deck[idx];
    document.getElementById('progress').textContent = 'Card ' + (idx + 1) + ' of ' + deck.length + ' · Click card to flip';
    document.getElementById('label').textContent = flipped ? 'Answer' : 'Question';
    document.getElementById('face').textContent = flipped ? c.a : c.q;
  }
  const doFlip = () => { flipped = !flipped; render(); };
  document.getElementById('card').onclick = doFlip;
  document.getElementById('flip').onclick = doFlip;
  document.getElementById('prev').onclick = () => { idx = (idx - 1 + deck.length) % deck.length; flipped = false; render(); };
  document.getElementById('next').onclick = () => { idx = (idx + 1) % deck.length; flipped = false; render(); };
  document.getElementById('addForm').onsubmit = e => {
    e.preventDefault();
    deck.push({ q: document.getElementById('q').value.trim(), a: document.getElementById('a').value.trim() });
    try { localStorage.setItem(KEY, JSON.stringify(deck)); } catch {}
    document.getElementById('q').value = '';
    document.getElementById('a').value = '';
    idx = deck.length - 1; flipped = false; render();
  };
  render();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" — an interactive study flashcard deck with flip animations, navigation, custom card creation, and local save.`,
    html,
    engineUsed: 'local',
  };
}

export function buildDevToolkitApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  .tabs { display: flex; gap: 6px; background: #F4F5F7; padding: 4px; border-radius: 8px; margin-bottom: 18px; }
  .tab { flex: 1; border: 0; background: transparent; padding: 8px; border-radius: 6px; font-size: 12px; font-weight: 600; color: #475569; cursor: pointer; }
  .tab.active { background: #fff; color: var(--ink); box-shadow: 0 1px 2px rgba(15,23,42,.08); }
  .out { font-family: ui-monospace, monospace; background: #0F172A; color: #E2E8F0; padding: 14px; border-radius: 10px; font-size: 14px; word-break: break-all; margin: 12px 0; min-height: 48px; }
  .meter { height: 6px; background: #E2E8F0; border-radius: 999px; overflow: hidden; margin-bottom: 14px; }
  .meter div { height: 100%; transition: width .2s ease; }
  .panel { display: none; } .panel.active { display: block; }
  textarea { width: 100%; min-height: 150px; font-family: ui-monospace, monospace; }
</style></head><body>
<div class="app">
  <h1>${title}</h1>
  <p class="sub">Generate strong passwords & UUIDs, format JSON, and encode/decode Base64 completely offline.</p>
  <div class="tabs">
    <button class="tab active" data-tab="pw">Password</button>
    <button class="tab" data-tab="json">JSON Formatter</button>
    <button class="tab" data-tab="b64">Base64 & UUID</button>
  </div>
  <div class="panel active" id="p-pw">
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">
      <label style="font-size:12px;font-weight:600">Length: <span id="lenVal">20</span></label>
      <input id="len" type="range" min="8" max="48" value="20" style="flex:1" />
    </div>
    <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;margin-bottom:8px">
      <label><input id="optUpper" type="checkbox" checked /> Uppercase</label>
      <label><input id="optNum" type="checkbox" checked /> Numbers</label>
      <label><input id="optSym" type="checkbox" checked /> Symbols</label>
    </div>
    <div class="out" id="pwOut"></div>
    <div class="meter"><div id="pwBar"></div></div>
    <div style="display:flex;gap:8px">
      <button class="primary" id="genPw">Generate New</button>
      <button class="ghost" id="copyPw">Copy Password</button>
    </div>
  </div>
  <div class="panel" id="p-json">
    <textarea id="jsonIn" placeholder='{"hello":"world","items":[1,2,3]}'></textarea>
    <div style="display:flex;gap:8px;margin:10px 0">
      <button class="primary" id="fmtJson">Prettify</button>
      <button class="ghost" id="minJson">Minify</button>
    </div>
    <div id="jsonStatus" style="font-size:12px;font-weight:600"></div>
  </div>
  <div class="panel" id="p-b64">
    <textarea id="b64In" placeholder="Type text or Base64 string..."></textarea>
    <div style="display:flex;gap:8px;margin:10px 0;flex-wrap:wrap">
      <button class="primary" id="encB64">Encode Base64</button>
      <button class="ghost" id="decB64">Decode Base64</button>
      <button class="ghost" id="genUuid">New UUID v4</button>
    </div>
    <div class="out" id="b64Out"></div>
  </div>
</div>
<script>
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    document.getElementById('p-' + t.dataset.tab).classList.add('active');
  });
  function genPw() {
    let chars = 'abcdefghijklmnopqrstuvwxyz';
    if (document.getElementById('optUpper').checked) chars += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    if (document.getElementById('optNum').checked) chars += '0123456789';
    if (document.getElementById('optSym').checked) chars += '!@#$%^&*()-_=+[]{}';
    const len = Number(document.getElementById('len').value);
    document.getElementById('lenVal').textContent = len;
    const arr = new Uint32Array(len);
    crypto.getRandomValues(arr);
    const pw = Array.from(arr, n => chars[n % chars.length]).join('');
    document.getElementById('pwOut').textContent = pw;
    const bar = document.getElementById('pwBar');
    const score = Math.min(100, Math.round((len / 24) * 70 + (chars.length > 60 ? 30 : 15)));
    bar.style.width = score + '%';
    bar.style.background = score >= 80 ? '#059669' : score >= 55 ? '#D97706' : '#DC2626';
  }
  document.getElementById('len').oninput = genPw;
  document.getElementById('genPw').onclick = genPw;
  document.getElementById('copyPw').onclick = () => navigator.clipboard?.writeText(document.getElementById('pwOut').textContent);
  document.getElementById('fmtJson').onclick = () => {
    try {
      const p = JSON.parse(document.getElementById('jsonIn').value);
      document.getElementById('jsonIn').value = JSON.stringify(p, null, 2);
      document.getElementById('jsonStatus').textContent = '✓ Valid JSON formatted';
      document.getElementById('jsonStatus').style.color = '#059669';
    } catch (e) {
      document.getElementById('jsonStatus').textContent = '✕ ' + e.message;
      document.getElementById('jsonStatus').style.color = '#DC2626';
    }
  };
  document.getElementById('minJson').onclick = () => {
    try {
      const p = JSON.parse(document.getElementById('jsonIn').value);
      document.getElementById('jsonIn').value = JSON.stringify(p);
      document.getElementById('jsonStatus').textContent = '✓ Minified';
      document.getElementById('jsonStatus').style.color = '#059669';
    } catch (e) {
      document.getElementById('jsonStatus').textContent = '✕ ' + e.message;
      document.getElementById('jsonStatus').style.color = '#DC2626';
    }
  };
  document.getElementById('encB64').onclick = () => {
    document.getElementById('b64Out').textContent = btoa(unescape(encodeURIComponent(document.getElementById('b64In').value)));
  };
  document.getElementById('decB64').onclick = () => {
    try { document.getElementById('b64Out').textContent = decodeURIComponent(escape(atob(document.getElementById('b64In').value.trim()))); }
    catch { document.getElementById('b64Out').textContent = 'Invalid Base64 input'; }
  };
  document.getElementById('genUuid').onclick = () => { document.getElementById('b64Out').textContent = crypto.randomUUID(); };
  genPw();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" — an offline developer & security toolkit with password strength generator, JSON formatter, Base64, and UUID v4.`,
    html,
    engineUsed: 'local',
  };
}

export function buildSketchpadApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
  .swatch { width: 24px; height: 24px; border-radius: 50%; border: 2px solid #E2E8F0; cursor: pointer; }
  .swatch.active { border-color: #0F172A; transform: scale(1.1); }
  canvas { width: 100%; height: 420px; background: #fff; border: 1px solid var(--border); border-radius: 10px; touch-action: none; cursor: crosshair; display: block; }
</style></head><body>
<div class="app">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
    <h1>${title}</h1>
    <div style="display:flex;gap:6px">
      <button class="ghost" id="undoBtn" type="button">Undo</button>
      <button class="ghost" id="clearBtn" type="button">Clear</button>
      <button class="primary" id="saveBtn" type="button">Save PNG</button>
    </div>
  </div>
  <p class="sub">Draw freely with mouse or touch, switch brush colors, undo strokes, and export PNG.</p>
  <div class="bar" id="colors">
    <label style="font-size:12px;font-weight:600;margin-left:auto">Size: <input id="size" type="range" min="1" max="28" value="4" style="vertical-align:middle" /></label>
    <button class="ghost" id="eraser" type="button">Eraser</button>
  </div>
  <canvas id="c" width="900" height="460"></canvas>
</div>
<script>
  const c = document.getElementById('c'), ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const palette = ['#0F172A', '#1D4ED8', '#059669', '#DC2626', '#D97706', '#7C3AED', '#EC4899'];
  let color = palette[0], drawing = false, history = [c.toDataURL()];
  const bar = document.getElementById('colors');
  palette.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'swatch' + (i === 0 ? ' active' : ''); b.style.background = p;
    b.onclick = () => { color = p; document.querySelectorAll('.swatch').forEach(x => x.classList.remove('active')); b.classList.add('active'); };
    bar.insertBefore(b, bar.firstChild);
  });
  function pt(e) {
    const r = c.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const y = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
    return { x: x * (c.width / r.width), y: y * (c.height / r.height) };
  }
  function start(e) { drawing = true; const p = pt(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); }
  function move(e) {
    if (!drawing) return; e.preventDefault();
    const p = pt(e); ctx.lineWidth = Number(document.getElementById('size').value);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = color;
    ctx.lineTo(p.x, p.y); ctx.stroke();
  }
  function end() { if (!drawing) return; drawing = false; history.push(c.toDataURL()); if (history.length > 25) history.shift(); }
  c.addEventListener('mousedown', start); c.addEventListener('mousemove', move); window.addEventListener('mouseup', end);
  c.addEventListener('touchstart', start, { passive: false }); c.addEventListener('touchmove', move, { passive: false }); window.addEventListener('touchend', end);
  document.getElementById('eraser').onclick = () => { color = '#FFFFFF'; document.querySelectorAll('.swatch').forEach(x => x.classList.remove('active')); };
  document.getElementById('clearBtn').onclick = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); history.push(c.toDataURL()); };
  document.getElementById('undoBtn').onclick = () => {
    if (history.length <= 1) return; history.pop();
    const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0); img.src = history[history.length - 1];
  };
  document.getElementById('saveBtn').onclick = () => {
    const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = 'sketch.png'; a.click();
  };
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" — an interactive drawing canvas with color swatches, brush sizing, eraser, undo stack, and PNG export.`,
    html,
    engineUsed: 'local',
  };
}

export function buildBeatMakerApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  body { background: #0B1120; color: #F8FAFC; }
  .app { background: #111827; border-color: #1F2937; }
  .sub { color: #94A3B8; }
  .grid { display: grid; grid-template-columns: 76px repeat(8, 1fr); gap: 6px; align-items: center; margin: 16px 0; }
  .lbl { font-size: 12px; font-weight: 600; color: #CBD5E1; }
  .pad { height: 42px; border: 1px solid #334155; background: #1E293B; border-radius: 7px; cursor: pointer; }
  .pad.on { background: var(--accent); border-color: #60A5FA; }
  .pad.now { outline: 2px solid #FBBF24; }
</style></head><body>
<div class="app">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
    <div><h1>${title}</h1><p class="sub">Click pads to program an 8-step drum groove powered by the Web Audio API.</p></div>
    <div style="display:flex;gap:8px;align-items:center">
      <label style="font-size:12px;color:#CBD5E1">BPM <strong id="bpmVal">116</strong> <input id="bpm" type="range" min="70" max="170" value="116" style="width:90px;vertical-align:middle" /></label>
      <button class="primary" id="playBtn" type="button">Play</button>
      <button class="ghost" id="clearBtn" type="button" style="background:#1E293B;color:#E2E8F0;border-color:#334155">Clear</button>
    </div>
  </div>
  <div class="grid" id="grid"></div>
</div>
<script>
  const tracks = ['Kick', 'Snare', 'Hi-Hat', 'Bass'];
  const state = [
    [1,0,0,0,1,0,0,0],
    [0,0,1,0,0,0,1,0],
    [1,1,1,1,1,1,1,1],
    [1,0,0,1,0,0,1,0]
  ];
  let ac = null, step = 0, timer = null;
  function tone(track) {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    if (track === 0) { o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14); g.gain.setValueAtTime(0.45, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18); }
    else if (track === 1) { o.type = 'triangle'; o.frequency.setValueAtTime(220, t); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.1); }
    else if (track === 2) { o.type = 'square'; o.frequency.setValueAtTime(1400, t); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.04); }
    else { o.type = 'sawtooth'; o.frequency.setValueAtTime(110, t); g.gain.setValueAtTime(0.14, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16); }
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.2);
  }
  function render() {
    const grid = document.getElementById('grid'); grid.innerHTML = '';
    tracks.forEach((name, r) => {
      const l = document.createElement('div'); l.className = 'lbl'; l.textContent = name; grid.appendChild(l);
      for (let c = 0; c < 8; c++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pad' + (state[r][c] ? ' on' : '') + (timer && step === c ? ' now' : '');
        b.onclick = () => { state[r][c] = state[r][c] ? 0 : 1; if (state[r][c]) tone(r); render(); };
        grid.appendChild(b);
      }
    });
  }
  function tick() {
    tracks.forEach((_, r) => { if (state[r][step]) tone(r); });
    render();
    step = (step + 1) % 8;
  }
  function stop() { clearInterval(timer); timer = null; document.getElementById('playBtn').textContent = 'Play'; render(); }
  function start() {
    const bpm = Number(document.getElementById('bpm').value);
    const ms = Math.round((60 / bpm / 2) * 1000);
    if (timer) clearInterval(timer);
    timer = setInterval(tick, ms);
    document.getElementById('playBtn').textContent = 'Stop';
  }
  document.getElementById('playBtn').onclick = () => timer ? stop() : start();
  document.getElementById('bpm').oninput = e => { document.getElementById('bpmVal').textContent = e.target.value; if (timer) start(); };
  document.getElementById('clearBtn').onclick = () => { state.forEach(r => r.fill(0)); render(); };
  render();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" — an 8-step Web Audio beat maker drum pad with BPM control and Kick/Snare/Hi-Hat/Bass tracks.`,
    html,
    engineUsed: 'local',
  };
}

export function buildTicTacToeApp(title: string): ExtraBuildTemplate {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BASE_CSS}
  .app { max-width: 400px; text-align: center; }
  .board { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 18px 0; }
  .cell { aspect-ratio: 1; font-size: 40px; font-weight: 800; border: 1px solid var(--border); background: #F8FAFC; border-radius: 12px; cursor: pointer; color: #0F172A; }
  .cell.X { color: #1D4ED8; } .cell.O { color: #DC2626; }
  .score { display: flex; justify-content: space-around; font-size: 13px; color: var(--muted); margin-bottom: 12px; }
</style></head><body>
<div class="app">
  <h1>${title}</h1>
  <p class="sub" id="status">Your turn (X)</p>
  <div class="score"><span>You (X): <strong id="sx">0</strong></span><span>AI (O): <strong id="so">0</strong></span><span>Draws: <strong id="sd">0</strong></span></div>
  <div class="board" id="board"></div>
  <button class="primary" id="reset">New Round</button>
</div>
<script>
  const wins = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  let grid = Array(9).fill(''), over = false, sx = 0, so = 0, sd = 0;
  function winner(b) { for (const [a,c,d] of wins) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a]; return b.includes('') ? null : 'D'; }
  function aiMove() {
    const empty = grid.map((v, i) => v ? -1 : i).filter(i => i >= 0);
    for (const p of ['O', 'X']) {
      for (const i of empty) { const copy = grid.slice(); copy[i] = p; if (winner(copy) === p) return i; }
    }
    return empty.includes(4) ? 4 : empty[Math.floor(Math.random() * empty.length)];
  }
  function check() {
    const w = winner(grid);
    if (!w) return false;
    over = true;
    if (w === 'X') { sx++; document.getElementById('status').textContent = 'You win! 🎉'; }
    else if (w === 'O') { so++; document.getElementById('status').textContent = 'AI wins — try again!'; }
    else { sd++; document.getElementById('status').textContent = 'Draw!'; }
    document.getElementById('sx').textContent = sx;
    document.getElementById('so').textContent = so;
    document.getElementById('sd').textContent = sd;
    return true;
  }
  function render() {
    const el = document.getElementById('board'); el.innerHTML = '';
    grid.forEach((v, i) => {
      const b = document.createElement('button');
      b.className = 'cell ' + v; b.textContent = v;
      b.onclick = () => {
        if (over || grid[i]) return;
        grid[i] = 'X'; render();
        if (check()) return;
        const m = aiMove();
        if (m !== undefined) { grid[m] = 'O'; render(); check(); }
      };
      el.appendChild(b);
    });
  }
  document.getElementById('reset').onclick = () => { grid = Array(9).fill(''); over = false; document.getElementById('status').textContent = 'Your turn (X)'; render(); };
  render();
</script></body></html>`;
  return {
    title,
    summary: `Built "${title}" with a smart AI opponent, score tracking, and instant rematch.`,
    html,
    engineUsed: 'local',
  };
}
