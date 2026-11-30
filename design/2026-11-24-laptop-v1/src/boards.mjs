// Board markup for the laptop v1 mockups. Each board is one 1366×768 app frame plus a note.
import { CHIPS, COUNTS, ZERO_COUNTS, ICE_SLOTS, LP_PASSES, LP_PASS_META, LP_SLOTS, LP_START, NEAR_9, OPERATORS, SCATTER_N, STATS, TODAY, TODAY_TOTALS, badge, chip, f1, lid, passAvg, prevReading, r1, removed, whereNow } from './data.mjs';

const UM = '<span class="mu">µm</span>';
const um = (s) => s.replaceAll('µm', UM);
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="${d}"></path></svg>`;
const I = {
  home: 'M3 21V9l6 4V9l6 4V4h6v17z',
  chips: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  analyze: 'M4 20V11M10 20V5M16 20v-6M3 20h18',
  setup: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
  scan: 'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M7 12h10',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
};
const res = ([label, cls]) => `<span class="res ${cls}">${label}</span>`;
const kbd = (k, amb = false) => `<kbd${amb ? ' class="amb"' : ''}>${k}</kbd>`;
const op = (name) => OPERATORS.find((o) => o.name === name);
const av = (name) => `<span class="avatar">${op(name).ini}</span>`;

// ---------- frame ----------
export const SYNC = {
  ok: { cls: '', text: 'Synced 2 min ago · 3 laptops' },
  fresh: { cls: '', text: 'Synced just now · 3 laptops' },
  offline: { cls: 'off', text: 'Offline · 6 changes will sync' },
  conflict: { cls: 'warn', text: '1 sync conflict · review' },
};

function rail(active, route, n) {
  const rs = (key, label, c) => `<a class="rs${route === key ? ' on' : ''}${c === 0 ? ' zero' : ''}">${label}<span class="c">${c}</span></a>`;
  const nav = (key, label, ic, k, extra = '') => `<a class="nav${active === key ? ' on' : ''}">${icon(ic)}${label}${extra}<span class="k">${k}</span></a>`;
  return `<nav class="rail">
    ${nav('home', 'Home', I.home, 'Ctrl+1')}
    <div class="sub-nav">
      ${rs('checkin', 'Check-In', n.checkIn)}
      ${rs('mount', 'Mount', n.mount)}
      ${rs('grind', 'Grind &amp; Polish', n.grind)}
      ${rs('final', 'Final inspection', n.final)}
      ${rs('checkout', 'Check-Out', n.checkOut)}
      ${n.failed ? `<div class="rs-div">Off the route</div>${rs('failed', 'Failed chips', n.failed)}` : ''}
    </div>
    ${nav('chips', 'Chips', I.chips, 'Ctrl+2')}
    ${nav('analyze', 'Analyze', I.analyze, 'Ctrl+3')}
    ${nav('setup', 'Setup', I.setup, 'Ctrl+4')}
    <div class="grow"></div>
    <div class="keys">
      <span class="kt">Keys</span>
      ${kbd('F2')}<span>Scan or find a chip</span>
      ${kbd('Esc')}<span>Back · close panel</span>
      ${kbd('?')}<span>All shortcuts</span>
    </div>
  </nav>`;
}

function top({ scan, scanFocus, scanPop, sync, who }) {
  return `<header class="top">
    <div class="brand"><b>Chip Tracker</b><small>DESK-2 · laptop</small></div>
    <label class="gscan${scanFocus ? ' focus' : ''}">${icon(I.scan)}<input value="${scan}" placeholder="Scan or type a chip ID" readonly>${kbd('F2')}${scanPop}</label>
    <span class="spacer"></span>
    <button class="sync ${sync.cls}"><i></i>${sync.text}</button>
    <div class="who">${av(who)}<div><div class="wl">Logging as</div><div class="wn">${who}</div></div><button class="sec sm">Switch</button></div>
  </header>`;
}

function frame(o) {
  const { active = 'home', route = '', scan = '', scanFocus = false, scanPop = '', sync = SYNC.ok, who = 'Mina', counts = COUNTS } = o;
  const back = o.back ? `<button class="ib" aria-label="Back">${icon(I.back)}</button>` : '';
  return `<div class="app">
    <div class="hz"></div>
    ${top({ scan, scanFocus, scanPop, sync, who })}
    <div class="main">
      ${rail(active, route, counts)}
      <main class="screen">
        <div class="bar">${back}<div class="tt">${o.crumb ? `<div class="crumb">${o.crumb}</div>` : ''}<h1>${um(o.title)}</h1>${o.sub ? `<div class="sub">${um(o.sub)}</div>` : ''}</div>${o.actions ?? ''}</div>
        ${o.banner ?? ''}<div class="body" style="grid-template-columns:${o.cols}">${o.body}</div>
        ${o.overlay ?? ''}
      </main>
    </div>
    ${o.annos ?? ''}${o.appOverlay ?? ''}
  </div>`;
}

// ---------- shared pieces ----------
function waitingPanel(n, empty = false) {
  const row = (c, unit, t, s) => `<div class="row${c === 0 ? ' zero' : ''}" style="${c === 0 ? 'opacity:.45' : ''}"><div style="width:44px;text-align:center"><div style="font:var(--font-count-lead);color:var(--amber)">${c}</div><div style="font:var(--font-unit-display);letter-spacing:var(--tracking-unit-display);color:var(--ink-muted);margin-top:4px">${c === 1 ? 'CHIP' : 'CHIPS'}</div></div><div class="grow"><div class="t">${t}</div><div class="s" style="white-space:normal">${s}</div></div><span class="go">→</span></div>`;
  return `<div class="panel">
    <div class="ph">Waiting for you<span class="r">Chips per step</span></div>
    ${row(n.checkIn, 'chips', 'Check-In', 'Pre-measure · accept or reject')}
    ${row(n.mount, 'chips', 'Mount', 'Accepted · ready for a fixture')}
    ${row(n.grind, 'chips', 'Grind &amp; Polish', n.grind ? 'On 2 fixtures · 2 near a film switch' : 'No fixtures running')}
    ${row(n.final, 'chips', 'Final inspection', 'Off the fixture · final checks')}
    ${row(n.checkOut, 'chips', 'Check-Out', 'Passed · log in the company MES, move out')}
    ${n.failed ? `<div class="rs-div" style="margin:10px 0 0;padding-top:8px">Off the route · only for failed chips</div>${row(n.failed, 'chips', 'Failed chips', 'Set for rework · remount when ready')}` : ''}
    ${empty ? `<p class="cap" style="margin-top:12px">Nothing waiting. Scan a chip or start a Check-In.</p>` : ''}
  </div>
  <div class="grid2"><button class="ghost">+ Check-In</button><button class="sec">Mount</button></div>`;
}

function lpSlotCells({ vals, sel = null, cur = null, outs = { 2: 'FAIL' }, prevPass = null, near = NEAR_9 }) {
  return LP_SLOTS.map(({ n, id }) => {
    if (outs[n]) return `<div class="slot out"><div class="top-l"><span class="n">${n}</span><span class="id">${tail(id)}</span></div><span class="v">${outs[n]}</span><span class="st">Off the fixture</span></div>`;
    const v = vals[n];
    const isNear = v != null && v <= near;
    const cls = ['slot', cur === n ? 'cur' : '', sel === n ? 'sel' : '', isNear ? 'near' : '', prevPass && v != null ? 'done' : ''].filter(Boolean).join(' ');
    const was = prevPass && v != null ? `<small class="cy">−${f1(prevReading(n, prevPass) - v)}</small>` : prevPass ? `<small>was ${f1(prevReading(n, prevPass))}</small>` : '';
    const st = v == null ? (cur === n ? 'Typing…' : 'Not read yet') : isNear ? 'Near switch' : 'Running';
    return `<div class="${cls}"><div class="top-l"><span class="n">${n}</span><span class="id">${tail(id)}</span></div><span class="v">${v == null ? '—' : f1(v)}${was}</span><span class="st">${st}</span></div>`;
  }).join('');
}

function filmPhase(passLabel, caption = true) {
  return `<div class="panel tight">
    <div class="ph">Film phase<span class="r">${passLabel}</span></div>
    <div class="seg"><button class="chip on">9 ${UM}</button><button class="chip off">6 ${UM}</button><button class="chip">3 ${UM}</button><button class="chip">0.5 ${UM}</button></div>
    ${caption ? `<p class="cap" style="margin-top:8px">9 ${UM} · batch · recipe v3 switches to 3 ${UM} at 30 ± 10 ${UM} left</p>` : ''}
  </div>`;
}

function passHistory(passes, { open = null, edited = {} } = {}) {
  const rows = passes.map((p) => {
    const m = LP_PASS_META[p];
    const n = Object.keys(LP_PASSES[p]).length;
    return `<tr class="${open === p ? 'sel' : ''}"><td>Pass ${p}${edited[p] ? '<span class="edited">EDITED</span>' : ''}</td><td>9 ${UM}</td><td>${m.t} · ${m.rpm}</td><td class="r">${n}</td><td class="r cy">−${f1(edited[p]?.avg ?? passAvg(p))}</td><td class="m">${m.by}</td></tr>`;
  }).join('');
  return `<table class="tbl dense"><thead><tr><th>Pass</th><th>Film</th><th>Time · rpm</th><th class="r">Read</th><th class="r">Avg removed</th><th>By</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Every µm gets the .mu span (keeps µ lowercase under text-transform), and panel heading text gets its own span. */
function tidy(html) {
  return html
    .replaceAll(UM, 'µm').replaceAll('µm', UM)
    .replace(/<div class="ph">([\s\S]*?)(?=<span class="(?:r|tag)[^"]*">|<\/div>)/g, (m, inner) => `<div class="ph"><span class="h">${inner}</span>`);
}
const board = (id, title, html, note) => ({ id, title, html: tidy(html), note });
/** Slot maps drop the TYPE-WAFER prefix shared by the whole fixture; full IDs sit in the table beside. */
const tail = (id) => id.split('-').slice(2).join('-');

// ================= 01 App frame =================
const b01 = (() => {
  const pop = `<div class="pop-res">
      <div class="row" style="padding:10px 12px;border-bottom:1px solid var(--line)"><div class="grow"><div class="t amb">${lid('LPDN2-0035')}</div><div class="s">LPDN2 · passed final inspection Nov 22</div></div>${res(['CHECKED OUT', 'pass'])}</div>
      <div class="flex" style="padding:10px 12px;gap:12px"><button class="btn" style="height:44px;flex-shrink:0">Open ${kbd('Enter')}</button><span class="cap" style="font:var(--font-sub)">A chip waiting at a step opens that step instead.</span></div>
    </div>`;
  const anno = (n, label, x, y) => `<div class="anno" style="left:${x}px;top:${y}px" title="${label}"><b>${n}</b></div>`;
  const body = `
    <div class="col">${waitingPanel(ZERO_COUNTS, true)}</div>
    <div class="col">
      <div class="panel"><div class="ph">On the machine<span class="r">0 fixtures running</span></div>
        <div class="empty"><span class="big">No fixtures running</span><p class="cap">Fixtures appear here when a run starts on any laptop. Mount chips to start one.</p><button class="ghost">+ Mount a fixture</button></div>
      </div>
      <div class="panel fill"><div class="ph">Today<span class="r">Nothing logged yet</span></div>
        <p class="cap">Every save on any laptop shows here with who logged it, newest first.</p>
      </div>
    </div>`;
  const annos = [
    anno(1, 'Global scan box', 714, 19), anno(2, 'Sync status', 800, 19), anno(3, 'Who is logging', 1300, 70),
    anno(4, 'Nav + route steps with counts', 200, 322), anno(5, 'Screen title bar', 760, 84), anno(6, 'Shortcut card', 200, 616),
    anno(7, 'Empty states say what to do', 870, 202),
  ].join('');
  const html = frame({ active: 'home', route: '', counts: ZERO_COUNTS, scan: lid('LPDN2-0035'), scanFocus: true, scanPop: pop, sync: SYNC.fresh, title: 'Home', sub: 'Mon Nov 23 · 0 fixtures running', cols: '340px minmax(0,1fr)', body, annos });
  return board('01', 'App frame · empty Home', html, {
    what: `<p>The desktop shell every board shares. The amber markers are mockup labels only.</p>
      <ol class="legend"><li><b>1</b>Global scan box. A scan with no text field focused lands here; F2 focuses it. Shown with a result for a chip that is already checked out; Enter opens it.</li>
      <li><b>2</b>Sync status: last sync and laptops seen, offline, or an open conflict. Click opens Setup › Sync.</li>
      <li><b>3</b>Who is logging, with Switch.</li>
      <li><b>4</b>Left rail. Replaces the phone tab bar. The five route steps sit under Home with live counts, so every step is one click away.</li>
      <li><b>5</b>Screen title bar with breadcrumb, back button and screen actions.</li>
      <li><b>6</b>Shortcut card. ? opens the full list.</li>
      <li><b>7</b>Empty state: a fresh laptop with nothing waiting. Counts fade at 0 and each panel says what to do.</li></ol>`,
    replaces: 'Phone tab bar, scan FAB and Scan screen (14, 14b). Empty Home has no phone screenshot.',
    keys: ['F2 focuses the scan box from anywhere', 'Ctrl+1 to Ctrl+4 switch the four sections', 'Esc goes back or closes a side panel'],
  });
})();

// ================= 02 Who's logging =================
const b02 = (() => {
  const tiles = OPERATORS.map((o) => `<button class="op${o.name === 'Mina' ? ' on' : ''}"><span class="kk"><span class="avatar">${o.ini}</span>${kbd(String(o.key))}</span><span><span class="nm">${o.name}</span><br><span class="ls">${o.last.replace(' · ', '<br>')}</span></span></button>`).join('');
  const overlay = `<div class="scrim"></div>
    <div class="dialog" style="width:820px;padding:28px">
      <div class="flex sb" style="align-items:flex-start"><div><h3>Who's logging?</h3><div class="sub" style="margin-top:6px">DESK-2 · every record you save carries your name</div></div><span class="tag">Shown at start and on Switch</span></div>
      <div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin:22px 0 18px">${tiles}</div>
      <label class="lb">Or type a name · or scan your badge</label>
      <div class="in focus" style="margin-bottom:18px"><span class="ph-t" style="color:var(--ink-placeholder)">Name or badge code</span><span class="caret"></span></div>
      <div class="flex sb"><button class="ghost">+ Add operator</button><div class="flex"><span class="cap">Press 1 to 5, or click a name</span><button class="btn">Log as Mina ${kbd('Enter')}</button></div></div>
    </div>`;
  const body = `<div class="col">${waitingPanel(COUNTS)}</div><div class="col"><div class="panel fill"><div class="ph">On the machine</div></div></div>`;
  const html = frame({ active: 'home', title: 'Home', sub: 'Mon Nov 23 · 2 fixtures running', cols: '340px minmax(0,1fr)', body, appOverlay: overlay });
  return board('02', "Who's logging?", html, {
    what: `<p>Shown when the app opens and when someone clicks <b>Switch</b> in the top bar. One click, a number key, a typed name or a badge scan picks the operator. Each tile shows when and where that person last logged.</p>
      <p>The name stamps every record: check-ins, passes, fixes and edit log entries. It is not a login and has no password.</p>`,
    replaces: 'New. The phone has one user and no picker.',
    keys: ['1 to 5 pick a person, Enter confirms', 'Typing filters the list; a badge scan picks directly', 'Esc is disabled at start: someone must be picked'],
  });
})();

// ================= 03 Home =================
/** Home's three columns for a set of route counts; `extra` goes under On the machine. */
function homeBody(counts, extra = '') {
  const lp01 = { 1: 41.8, 3: 37.2, 4: 61.5, 6: 29.4 };
  const lpCells = LP_SLOTS.map(({ n }) => {
    if (n === 2) return `<div class="slot out" style="min-height:58px"><span class="n">${n}</span><span class="st fl" style="color:var(--fail)">Fail</span></div>`;
    if (n === 5) return `<div class="slot out" style="min-height:58px"><span class="n">${n}</span><span class="st amb">Rework</span></div>`;
    const v = lp01[n];
    return `<div class="slot${v <= NEAR_9 ? ' near' : ''}" style="min-height:58px"><span class="n">${n}</span><span class="v" style="font-size:17px">${f1(v)}</span></div>`;
  }).join('');
  const iceCells = ICE_SLOTS.map((s) => `<i class="${s.out ? 'p' : 'r'}"></i>`).join('');
  const sts = (cls, label, n) => `<span class="sts${n === 0 ? ' zero' : ''}"><i style="background:var(--${cls})"></i>${label} ${n}</span>`;
  const activity = TODAY.map(([t, who, desk, text]) => `<div class="row" style="align-items:flex-start;gap:8px;padding:6px 0"><div style="width:48px;flex-shrink:0"><div style="font:var(--font-sub);color:var(--ink-2)">${t}</div><div style="font:var(--font-micro);color:var(--ink-muted)">${desk}</div></div>${av(who)}<div class="grow" style="font:var(--font-sub);letter-spacing:0;color:var(--ink);white-space:normal">${um(text)}</div></div>`).join('');
  return `
    <div class="col">${waitingPanel(counts)}</div>
    <div class="col">
      <div class="panel"><div class="ph">On the machine<span class="r">2 running · 1 free</span></div>
        <div style="border:1px solid var(--line);padding:12px;margin-bottom:10px">
          <div class="flex sb"><b style="font:var(--font-screen-title);letter-spacing:.08em;color:var(--amber)">FX-LP-01</b><span class="res run">Grind · 9 ${UM}</span></div>
          <div class="sub" style="margin:4px 0 10px">LPDN2 · pass 4 done · recipe v3 · last pass 09:50 by Mina</div>
          <div class="slots" style="grid-template-columns:repeat(6,minmax(0,1fr))">${lpCells}</div>
          <div class="flex sb" style="margin-top:10px">${sts('cyan', 'Running', 4)}<span class="amb" style="font:var(--font-body-sm)">2 near switch →</span></div>
        </div>
        <div style="border:1px solid var(--line);padding:12px;margin-bottom:10px">
          <div class="flex sb"><b style="font:var(--font-screen-title);letter-spacing:.08em;color:var(--amber)">FX-ICE-02</b><span class="res run">Polish · 0.5 ${UM}</span></div>
          <div class="sub" style="margin:4px 0 10px">Iceman · batch polish · pass 8 done · last pass 10:15 by Arjun</div>
          <div class="mini" style="grid-template-columns:repeat(16,minmax(0,1fr))">${iceCells}</div>
          <div class="flex" style="margin-top:10px">${sts('cyan', 'Running', 14)}${sts('ink-muted', 'Stand By', 2)}</div>
        </div>
        <div class="flex sb" style="border:1px dashed var(--line-strong);padding:0 12px;min-height:48px"><span><b style="font:var(--font-panel-heading);letter-spacing:.1em;color:var(--ink-2)">FX-LP-02</b> <span class="muted" style="font:var(--font-sub)">· LPDN2 · 6 slots · free</span></span><button class="ghost" style="height:44px">+ Mount</button></div>
      </div>${extra}
    </div>
    <div class="col">
      <div class="panel fill scroll" style="overflow:hidden"><div class="ph">Today<span class="r">All laptops</span></div>
        <div class="grid2" style="gap:6px;margin-bottom:8px">
          ${[['Checked in', TODAY_TOTALS.checkedIn, 'amb'], ['Passes', TODAY_TOTALS.passes, 'amb'], ['Rework', TODAY_TOTALS.rework, 'amb'], ['Fail', TODAY_TOTALS.fail, 'fl']].map(([l, n, c]) => `<div style="background:var(--surface-1);padding:6px 8px"><div class="${c}" style="font:var(--font-count)">${n}</div><div class="lb" style="margin:0;font-size:10px">${l}</div></div>`).join('')}
        </div>
        ${activity}
      </div>
    </div>`;
}
const b03 = (() => {
  const html = frame({ active: 'home', title: 'Home', sub: 'Mon Nov 23 · 2 fixtures running · 3 laptops', cols: '300px minmax(0,1fr) 360px', body: homeBody(COUNTS) });
  return board('03', 'Home', html, {
    what: `<p>Three columns: <b>Waiting for you</b> (route steps with counts, failed chips below the divider), <b>On the machine</b> (one card per fixture with readings per slot, near-switch slots in amber, free fixtures at the bottom) and <b>Today</b> (totals and every save from every laptop, with who and which desk).</p>
      <p>Clicking a count opens that step. Clicking a fixture card opens its run.</p>`,
    replaces: 'Phone Home (01) and Grind & Polish (04). The fixture cards were a separate phone screen.',
    keys: ['Tab walks the step rows and fixture cards; Enter opens', 'All numbers are counted from records, never stored'],
  });
})();

// ================= 04 Check-In · accept =================
const SESSION = ['LPDN2-0047', 'LPDN2-0046', 'LPDN2-0045', 'LPDN2-0044', 'LPDN2-0043', 'LPDN2-0042', 'LPDN2-0041'];
const SESSION_T = ['08:30', '07:50', '07:48', '07:46', '07:44', '07:42', '07:40'];
function checkInScreen({ mode }) {
  const reject = mode === 'reject';
  const current = reject ? 'LPDN2-0049' : 'LPDN2-0048';
  const sess = reject ? [['LPDN2-0048', '08:34', 150.6], ...SESSION.map((s, i) => [s, SESSION_T[i], chip(s).above])] : SESSION.map((s, i) => [s, SESSION_T[i], chip(s).above]);
  const done = sess.length;
  const rows = sess.map(([s, t, a], i) => `<tr class="${i === 0 && reject ? 'new' : ''}"><td class="m">${t}</td><td class="id">${lid(s)}</td><td class="r">${f1(a)}</td><td>${res(['ACCEPTED', 'pass'])}</td></tr>`).join('');
  const expected = ['0048', '0049', '0050', '0051', '0052'].map((n) => 'LPDN2-' + n).filter((s) => !(reject && s === 'LPDN2-0048'));
  const expRows = expected.map((s) => `<div class="wq${s === current ? ' on' : ''}"><span class="grow" style="font:var(--font-sub);letter-spacing:0">${lid(s)}</span></div>`).join('');
  const reasonBlock = reject ? `
      <div class="field" style="margin-top:12px"><label class="lb">Reject reason · type or pick</label>
        <div class="in focus">Di<span class="caret"></span></div>
        <div class="sugg">
          <div class="o on"><span><mark>Di</mark>cing damage</span><span class="n">used 1×</span>${kbd('Enter')}</div>
          <div class="o"><span>Keep “Di” as a new reason</span></div>
        </div>
      </div>` : '';
  const body = `
    <div class="col">
      <div class="panel">
        <label class="lb">Chip barcode</label>
        <div class="in big${reject ? '' : ' done'}">${lid(current)}</div>
        <div class="flex sb" style="margin-top:8px"><span class="cy" style="font:var(--font-label);letter-spacing:var(--tracking-label)">● USB SCANNER READY</span><span class="cy" style="font:var(--font-sub)">✓ On the expected list</span></div>
      </div>
      <div class="panel">
        <div class="ph">Pre-measure · result<span class="r">LPDN2 setup v3</span></div>
        <div class="flex" style="align-items:flex-end;gap:12px;margin-bottom:12px">
          <div><label class="lb">µm above square</label>
            <div class="in big${reject ? '' : ' focus'}" style="width:170px">${reject ? '<span style="color:var(--ink-placeholder)">—</span>' : '15<span class="caret"></span>'}<span class="unit">${UM}</span></div></div>
          <p class="cap" style="flex:1">${reject ? 'Not needed for a rejected chip. Stays blank, shown as —.' : 'Setup range 125 to 175 ' + UM + '. No default: empty stays blank.'}</p>
        </div>
        <div class="seg"><button class="chip${reject ? '' : ' on'}" style="height:var(--action-h)">Accept → Mount ${kbd('A')}</button><button class="chip${reject ? ' ng' : ''}" style="height:var(--action-h)">Reject ${kbd('R')}</button></div>
        ${reasonBlock}
      </div>
      <button class="btn full">${reject ? 'Save · reject' : 'Save · next chip'} ${kbd('Enter')}</button>
    </div>
    <div class="col">
      <div class="panel fill"><div class="ph">This session · ${done}<span class="r">Click a row to fix it</span></div>
        <table class="tbl dense"><thead><tr><th>Time</th><th>Chip ID</th><th class="r">${UM} above</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>
    <div class="col">
      <div class="panel fill"><div class="ph">Expected<span class="r">${12 - done} left</span></div>
        <div style="font:var(--font-sub);color:var(--ink-muted);margin-bottom:6px">${done} of 12 checked in</div>
        <div class="track" style="margin-bottom:10px"><i style="width:${(done / 12) * 100}%"></i></div>
        ${expRows}
        <button class="sec" style="margin-top:auto;width:100%">Import list</button>
      </div>
    </div>`;
  return frame({ active: 'home', route: 'checkin', back: true, sync: reject ? SYNC.offline : SYNC.ok, counts: reject ? { ...COUNTS, checkIn: COUNTS.checkIn - 1, mount: COUNTS.mount + 1 } : COUNTS, crumb: 'Home › <b>Check-In</b>', title: 'Check-In', sub: `LPDN2 · ${done} of 12 expected · scan the next chip`, cols: '380px minmax(0,1fr) 220px', body,
    actions: `<div class="seg" style="width:220px"><button class="chip on">LPDN2</button><button class="chip">Iceman</button></div>` });
}
const b04 = board('04', 'Check-In · accept', checkInScreen({ mode: 'accept' }), {
  what: `<p>Scan first. A scan lands in the chip field, checks it against the expected list and jumps to <b>µm above square</b>, the only pre-measure in the setup. Type the reading and press Enter: the chip is saved as Accept, appears at the top of <b>This session</b> and the next expected chip is loaded, ready for the next scan.</p>
    <p>No chip checks, no thickness and no photo, per Jin's field feedback. Expected chips sit in the right column with the current one lit.</p>`,
  replaces: 'Phone Check-In (02).',
  keys: ['Scan → reading → Enter: three actions per chip', 'A and R switch Accept and Reject when the reading field is empty', 'Shift+Tab goes back to the chip field'],
});
const b05 = board('05', 'Check-In · reject + offline', checkInScreen({ mode: 'reject' }), {
  what: `<p>Reject state. Pressing R (or clicking Reject) opens a free-text <b>reason</b> box with suggestions from earlier reasons, filtered as you type. Enter picks the highlighted suggestion; a new reason is kept as typed and joins the list.</p>
    <p>The top bar shows the <b>offline</b> state: the laptop lost the Box Drive folder, keeps saving locally and syncs the 6 changes when the folder is back. The last save (0048) flashes cyan at the top of the session.</p>`,
  replaces: 'Phone Check-In (02), reject path.',
  keys: ['R opens the reason box with focus in it', '↑ ↓ move through suggestions, Enter picks, Esc closes the list'],
});

// ================= 06 Fixture run + new pass =================
const b06 = (() => {
  const P = 4;
  const typed = { 1: 41.8, 3: 37.2, 4: 61.5 };
  const typing = { slot: 5, text: '52.7' };
  const vals = { ...typed, 5: 52.7 };
  const slotVals = { ...typed, 5: 52.7 };
  const rows = [1, 3, 4, 5, 6].map((n) => {
    const v = vals[n];
    const isCur = n === typing.slot;
    const isNear = v != null && v <= NEAR_9;
    const rm = v != null ? removed(n, P, v) : null;
    const input = isCur ? `<div class="in focus" style="width:104px">${typing.text}<span class="caret"></span></div>` : v != null ? `<div class="in done" style="width:104px">${f1(v)}</div>` : `<div class="in" style="width:104px;color:var(--ink-placeholder)">—</div>`;
    const state = v == null ? '<span class="muted">Not read</span>' : isNear ? '<span class="amb">Near switch</span>' : '<span class="muted">Running</span>';
    return `<tr class="${isCur ? 'cur' : isNear ? 'near' : ''}"><td><b class="amb" style="font:var(--font-slot-number)">S${n}</b></td><td class="m" style="font:var(--font-sub);letter-spacing:0">${lid('LPDN2-00' + (40 + n))}</td><td class="r m">${f1(prevReading(n, P))}</td><td>${input}</td><td class="r cy">${rm == null ? '—' : '−' + f1(rm)}</td><td>${state}</td></tr>`;
  }).join('');
  const entered = Object.keys(vals).length;
  const near = Object.entries(vals).filter(([, v]) => v <= NEAR_9).map(([s]) => s);
  const avg = passAvg(P, vals);
  const body = `
    <div class="col">
      ${filmPhase('Pass 3 done', false)}
      <div class="panel"><div class="ph">${UM} left to square<span class="tag">Live · pass 4</span></div>
        <div class="slots" style="grid-template-columns:repeat(3,minmax(0,1fr))">${lpSlotCells({ vals: slotVals, cur: 5, prevPass: P })}</div>
      </div>
      <div class="panel fill"><div class="ph">Pass history<span class="r">Click to open or fix</span></div>${passHistory([3, 2, 1])}</div>
    </div>
    <div class="col">
      <div class="panel fill">
        <div class="ph">New pass 4<span class="r">Draft kept if you leave</span></div>
        <div class="flex sb" style="margin-bottom:6px"><span class="lb" style="margin:0">1 · Batch inputs · shared by all slots</span><span class="tag">Same as pass 3 · Ctrl+D</span></div>
        <div style="display:grid;grid-template-columns:140px minmax(0,1.5fr) 70px 70px minmax(0,1fr);gap:8px;margin-bottom:12px">
          <div><span class="lb">Film grit</span><div class="seg"><button class="chip on" style="min-width:0;padding:0 4px">9</button><button class="chip off" style="min-width:0;padding:0 4px">6</button><button class="chip" style="min-width:0;padding:0 4px">3</button><button class="chip" style="min-width:0;padding:0 4px">0.5</button></div></div>
          <div><span class="lb">Film used</span><div class="in sel" style="font:var(--font-body-sm)">F9-007 · 23 uses</div></div>
          <div><span class="lb">Time</span><div class="in done">3:00</div></div>
          <div><span class="lb">RPM</span><div class="in done">300</div></div>
          <div><span class="lb">Setting</span><div class="in sel" style="font:var(--font-body-sm)">Setting B</div></div>
        </div>
        <div class="flex sb" style="margin-bottom:4px"><span class="lb" style="margin:0">2 · Readings · ${UM} left to square</span><span class="cap" style="font:var(--font-sub)">${entered} of 5 entered</span></div>
        <table class="tbl dense"><thead><tr><th>Slot</th><th>Chip</th><th class="r">Pass 3</th><th>Now</th><th class="r">Removed</th><th>State</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="flex sb" style="margin:8px 0">
          <span style="font:var(--font-body-sm)">Average removed so far <b class="cy">−${f1(avg)} ${UM}</b></span>
          <span class="flex" style="gap:6px;font:var(--font-sub);color:var(--ink-muted)">${kbd('Enter')} next slot ${kbd('Shift+Tab')} back</span>
        </div>
        <div class="hint">◆ <span>Slot ${near.join(', ')} within 30 ± 10 ${UM} of the square. Recipe v3: switch to 3 ${UM} after this pass.</span></div>
        <div class="flex mt" style="justify-content:flex-end;padding-top:10px"><span class="cap" style="margin-right:auto">S6 not read yet · a blank stays blank</span><button class="btn">Save pass 4 ${kbd('Ctrl+Enter')}</button></div>
      </div>
    </div>`;
  const html = frame({ active: 'home', route: 'grind', back: true, crumb: 'Home › Grind &amp; Polish › <b>FX-LP-01</b>', title: 'FX-LP-01 · new pass 4', sub: 'LPDN2 · Grind & Polish · recipe v3 · 5 chips running', cols: 'minmax(430px,1fr) minmax(0,1.6fr)', body,
    actions: `<span class="flex" style="font:var(--font-sub);color:var(--ink-muted)">${kbd('Esc')} back to the run</span>` });
  return board('06', 'Fixture run + new pass', html, {
    what: `<p>The screen typed at the microscope. <b>Left:</b> the run (film phase, slot map updating live as readings go in, pass history). <b>Right:</b> the new pass: batch inputs on one row, prefilled from the last pass (Ctrl+D), then one row per running slot. Type a reading with the number row or numpad, press Enter, and focus moves to the next slot.</p>
      <p>Each row shows the last reading, the live removal (cyan) and the state. Slot 3 crossed 40 ${UM}, so its row and slot turn amber and the recipe hint updates. Ctrl+Enter saves the pass in one transaction.</p>`,
    replaces: 'Phone Fixture run (05, 06), New pass (05d) and Pass entry (07): two phone steps become one view.',
    keys: ['Enter or Tab: next slot · Shift+Tab: previous', 'Ctrl+Enter: save pass · Esc: back, draft kept', 'Ctrl+D: same batch inputs as the last pass'],
  });
})();

// ================= 07 Pass view / correction =================
const TYPO = { slot: 6, was: 24.9, now: 29.4 };
function runBase({ vals, outs, sel, passes, edited = {}, nearNote, open }) {
  return `
    <div class="col">
      ${filmPhase('Pass 4 done')}
      <div class="panel"><div class="ph">${UM} left to square<span class="tag">Last reading</span></div>
        <div class="slots" style="grid-template-columns:repeat(3,minmax(0,1fr))">${lpSlotCells({ vals, outs, sel })}</div>
      </div>
      <div class="hint">◆ <span>${nearNote}</span></div>
    </div>
    <div class="col">
      <div class="panel fill"><div class="ph">Pass history<span class="r">Click to open or fix</span></div>${passHistory(passes, { open, edited })}
        <div class="flex mt" style="padding-top:12px"><button class="btn">+ New pass 5 ${kbd('N')}</button><button class="sec">Polish · one at a time</button></div>
      </div>
    </div>`;
}
const b07 = (() => {
  const P = 4;
  const stored = { ...LP_PASSES[P], [TYPO.slot]: TYPO.was };
  const fixed = { ...LP_PASSES[P] };
  const rows = Object.keys(stored).map(Number).map((n) => {
    const isFix = n === TYPO.slot;
    const v = isFix ? TYPO.now : stored[n];
    const input = isFix ? `<div class="in focus" style="width:110px">29.4<span class="caret"></span></div>` : `<span style="font:var(--font-value)">${f1(v)}</span>`;
    const rm = isFix ? `<span class="cy">−${f1(removed(n, P, TYPO.now))}</span> <span class="muted" style="text-decoration:line-through">−${f1(removed(n, P, TYPO.was))}</span>` : `<span class="cy">−${f1(removed(n, P, v))}</span>`;
    return `<tr class="${isFix ? 'cur' : ''}"><td><b class="amb" style="font:var(--font-slot-number)">S${n}</b></td><td class="m" style="font:var(--font-sub);letter-spacing:0">${lid('LPDN2-00' + (40 + n))}</td><td>${input}</td><td class="r">${rm}</td></tr>`;
  }).join('');
  const overlay = `<div class="scrim" style="right:var(--drawer-w)"></div>
    <aside class="drawer">
      <div class="dh"><div class="grow" style="flex:1"><h3>Pass 4 <span class="edited">EDITED</span></h3><div class="sub">FX-LP-01 · 9 ${UM} · 3:00 · 300 rpm · Mina 09:50</div></div><button class="ib">${icon(I.close)}</button></div>
      <div class="db">
        <div><span class="lb">Readings · ${UM} left to square</span>
          <table class="tbl dense"><thead><tr><th>Slot</th><th>Chip</th><th>Reading</th><th class="r">Removed</th></tr></thead><tbody>${rows}</tbody></table>
          <div class="kv"><span>Average removed this pass</span><span><span class="cy">−${f1(passAvg(P, fixed))} ${UM}</span> <span class="muted" style="text-decoration:line-through">−${f1(passAvg(P, stored))}</span></span></div>
        </div>
        <div class="hint c">Saving recalculates this pass, the next pass and the slot map.</div>
        <div><span class="lb">Edit log</span>
          <div class="tl">
            <div class="e rw"><div class="w">Now · Mina · DESK-2 · not saved</div><div class="t">Slot 6 reading 24.9 → 29.4 ${UM}</div><div class="s">Typed with digits swapped at the microscope</div></div>
            <div class="e"><div class="w">Today 09:55 · Arjun · DESK-1</div><div class="t">RPM — → 300</div><div class="s">Left blank at save, added from the machine log</div></div>
          </div>
        </div>
      </div>
      <div class="df"><button class="sec">Cancel</button><span class="grow" style="flex:1"></span><button class="btn">Save fix ${kbd('Ctrl+Enter')}</button></div>
    </aside>`;
  const vals = { ...LP_PASSES[P], [TYPO.slot]: TYPO.was };
  const body = runBase({ vals, outs: { 2: 'FAIL' }, sel: null, passes: [4, 3, 2, 1], open: 4, edited: { 4: { avg: passAvg(P, vals) } }, nearNote: `Slot 3, 6 within 30 ± 10 ${UM} of the square. Recipe v3: switch to 3 ${UM}.` });
  const html = frame({ active: 'home', route: 'grind', back: true, crumb: 'Home › Grind &amp; Polish › <b>FX-LP-01</b>', title: 'FX-LP-01', sub: 'LPDN2 · Grind & Polish · recipe v3 · pass 4 done', cols: 'minmax(0,1fr) minmax(0,1.1fr)', body, overlay });
  return board('07', 'Pass view · fix a reading', html, {
    what: `<p>Clicking a pass in the history opens it in a <b>right side panel</b>; the run stays visible on the left. Slot 6 was saved as 24.9 (digits swapped). Fixing it shows the new removal and the new pass average before saving, with the old values struck through.</p>
      <p>The <b>edit log</b> lists every change with old value, new value, time, operator and laptop. Saving marks the pass EDITED and writes a new log entry; nothing is overwritten silently.</p>`,
    replaces: 'Phone Pass view (05b). The phone pushes a full screen; the laptop uses a side panel.',
    keys: ['Enter on a history row opens the pass', '↑ ↓ pick a reading, Enter edits it, Ctrl+Enter saves the fix', 'Esc closes the panel without saving'],
  });
})();

// ================= 08 Remove slot · Rework =================
const b08 = (() => {
  const vals = { ...LP_PASSES[4] };
  const overlay = `<div class="scrim" style="right:var(--drawer-w)"></div>
    <aside class="drawer">
      <div class="dh"><div style="flex:1"><h3>Remove slot 5</h3><div class="sub">${lid('LPDN2-0045')} · after pass 4</div></div><button class="ib">${icon(I.close)}</button></div>
      <div class="db">
        <div><span class="lb">Status off the fixture</span>
          <div class="grid3">
            ${[['Stand By', 'Reached the square early', '1'], ['Rework', 'Fixable · back to the Mount queue, same ID', '2'], ['Fail', 'Done for good', '3']].map(([t, s, k], i) => `<button class="slot${i === 1 ? ' cur' : ''}" style="min-height:96px;text-align:left;cursor:pointer"><span class="flex sb"><b style="font:var(--font-panel-heading);letter-spacing:var(--tracking-panel-heading);color:${i === 2 ? 'var(--fail)' : 'var(--amber)'};text-transform:uppercase">${t}</b>${kbd(k)}</span><span style="font:var(--font-sub);color:var(--ink-2)">${s}</span></button>`).join('')}
          </div>
        </div>
        <div><label class="lb">Reason · type or pick</label>
          <div class="in focus">sk<span class="caret"></span></div>
          <div class="sugg">
            <div class="o on"><span><mark>Sk</mark>ew over tolerance</span><span class="n">used 9×</span>${kbd('Enter')}</div>
            <div class="o"><span>Keep “sk” as typed · adds it to the list</span></div>
          </div>
        </div>
        <div><label class="lb">Note · optional</label><div class="in" style="color:var(--ink-placeholder)">Skew seen at 50× on the left edge</div></div>
        <div class="hint">◆ <span>Rework count becomes ×1. The chip goes to Failed chips under Home and keeps its pass history.</span></div>
      </div>
      <div class="df"><button class="sec">Cancel</button><span style="flex:1"></span><button class="btn">Remove · Rework ${kbd('Ctrl+Enter')}</button></div>
    </aside>`;
  const body = runBase({ vals, outs: { 2: 'FAIL' }, sel: 5, passes: [4, 3, 2, 1], edited: { 4: { avg: passAvg(4) } }, nearNote: `Slot 3, 6 within 30 ± 10 ${UM} of the square. Recipe v3: switch to 3 ${UM}.` });
  const html = frame({ active: 'home', route: 'grind', back: true, crumb: 'Home › Grind &amp; Polish › <b>FX-LP-01</b>', title: 'FX-LP-01', sub: 'LPDN2 · Grind & Polish · recipe v3 · pass 4 done', cols: 'minmax(0,1fr) minmax(0,1.1fr)', body, overlay });
  return board('08', 'Remove slot · Rework', html, {
    what: `<p>Selecting slot 5 and pressing Delete (or Remove slot) opens the remove panel. Keys 1, 2 and 3 pick <b>Stand By</b>, <b>Rework</b> or <b>Fail</b>. The reason uses the same type-or-pick box as Check-In, so Pareto counts still group by reason.</p>
      <p>Pass 4 now shows EDITED after the fix on board 07. Removing the last running chip ends the run and frees the fixture.</p>`,
    replaces: 'Phone Remove chip sheet (09, 05c). Bottom sheets become right side panels.',
    keys: ['Arrow keys move around the slot map, Delete removes the selected slot', '1 / 2 / 3 pick the status, Ctrl+Enter confirms'],
  });
})();

// ================= 09 Final inspection + Check-Out =================
const b09 = (() => {
  const waiting = ICE_SLOTS.filter((s) => s.out);
  const wq = waiting.map((s, i) => `<div class="wq${i === 0 ? ' on' : ''}"><span class="grow amb" style="font:var(--font-body-sm)">${s.id}</span><span class="muted" style="font:var(--font-sub)">slot ${s.n}</span>${i === 0 ? '<span class="tag cy">Now</span>' : ''}</div>`).join('');
  const co = CHIPS.filter((c) => c.st === 'mes');
  const coRows = co.map((c) => `<div class="row"><div class="grow"><div class="t amb" style="font:var(--font-body-sm)">${c.id}</div><div class="s">Passed ${c.when} · Jin</div></div><button class="sec sm">✓ Check out</button></div>`).join('');
  const check = (label, k) => `<div class="toggle"><span>${label}</span><div class="seg" style="width:190px"><button class="chip on">OK ${kbd(k)}</button><button class="chip">NG ${kbd('N')}</button></div></div>`;
  const body = `
    <div class="col">
      <div class="panel">
        <div class="grid2" style="grid-template-columns:minmax(0,1fr) 250px;align-items:end;gap:16px">
          <div><label class="lb">Chip barcode</label><div class="in big done">${waiting[0].id}</div></div>
          <div><div class="route"><i class="d"></i><i class="d"></i><i class="d"></i><i class="c"></i><i></i></div><div class="route-l"><span>In</span><span>Mount</span><span>G&amp;P</span><span class="c">Final</span><span>Out</span></div><div class="sub" style="margin-top:8px">Iceman · FX-ICE-02 slot ${waiting[0].n} · Stand By</div></div>
        </div>
      </div>
      <div class="panel">
        <div class="ph">Checks<span class="tag">Example fields</span></div>
        <div class="grid2" style="grid-template-columns:minmax(0,1fr) 200px;gap:20px;align-items:start">
          <div>${check('Surface finish', 'O')}${check('Edge chipping', 'O')}${check('At polish square', 'O')}</div>
          <div><label class="lb">Final thickness (${UM})</label><div class="in focus">412.6<span class="caret"></span><span class="unit">${UM}</span></div><p class="cap" style="margin-top:8px">Enter moves to Result.</p></div>
        </div>
      </div>
      <div class="panel">
        <div class="ph">Result</div>
        <div class="grid2" style="grid-template-columns:minmax(0,1fr) 300px;gap:16px;align-items:center">
          <div class="seg"><button class="chip on" style="height:var(--action-h)">Pass ${kbd('P')}</button><button class="chip" style="height:var(--action-h)">Rework ${kbd('W')}</button><button class="chip" style="height:var(--action-h)">Fail ${kbd('F')}</button></div>
          <div class="toggle" style="border:none"><span>Check out now · already in the company MES</span><span class="knob"></span></div>
        </div>
      </div>
      <button class="btn full">Save · pass ${kbd('Ctrl+Enter')}</button>
    </div>
    <div class="col">
      <div class="panel"><div class="ph">Waiting · ${waiting.length}<span class="r">A scan picks one</span></div>${wq}</div>
      <div class="panel fill"><div class="ph">Check-Out · ${co.length}<span class="r">Passed, not ticked</span></div>
        ${coRows}
        <p class="cap" style="margin-top:10px">Tick after the chip is logged in the company MES and moved out to shipping.</p>
        <button class="ghost mt" style="width:100%">✓ Check out all ${co.length}</button>
      </div>
    </div>`;
  const html = frame({ active: 'home', route: 'final', back: true, who: 'Arjun', crumb: 'Home › <b>Final inspection</b>', title: 'Final inspection', sub: `${waiting.length} waiting · ${co.length} to check out`, cols: 'minmax(0,1fr) 400px', body });
  return board('09', 'Final inspection + Check-Out', html, {
    what: `<p>The <b>inspection form</b> for the scanned chip on the left; on the right the chips <b>waiting</b> for final inspection (from Stand By and finished runs) and the <b>Check-Out</b> list of passed chips still to tick. Pass moves the chip to Check-Out unless "Check out now" is on.</p>
      <p>Arjun is logging here: the operator follows the person, not the laptop.</p>`,
    replaces: 'Phone Final inspection (10) with its Check-Out list, which sat below the form.',
    keys: ['O / N set the focused check, ↑ ↓ move between checks', 'P / W / F pick Pass, Rework or Fail, Ctrl+Enter saves', 'Space ticks the focused Check-Out row'],
  });
})();

// ================= 10 Chips table + detail =================
const b10 = (() => {
  const order = ['LPDN2-0045', 'LPDN2-0046', 'LPDN2-0041', 'LPDN2-0043', 'LPDN2-0044', 'LPDN2-0042', 'LPDN2-0047', 'LPDN2-0048', 'LPDN2-0049', 'LPDN2-0050', 'LPDN2-0051', 'LPDN2-0052', 'LPDN2-0039'];
  const rows = order.map((s) => {
    const c = chip(s);
    const now = c.st === 'run' || c.st === 'scrap' || c.st === 'mount' ? f1(c.last) : '—';
    return `<tr class="${s === 'LPDN2-0045' ? 'sel' : ''}"><td class="id">${c.id}</td><td>${res(badge(c))}</td><td>${whereNow(c)}</td><td class="r">${now}</td><td class="m">${c.when.replace('Today ', '')}</td></tr>`;
  }).join('');
  const c = chip('LPDN2-0045');
  const passRows = [1, 2, 3, 4].map((p) => `<tr><td>${p} · 9 ${UM}</td><td class="r">${f1(LP_PASSES[p][5])}</td><td class="r ${p === 4 ? 'fl' : 'cy'}">${f1(removed(5, p, LP_PASSES[p][5]))}</td><td class="m">Mina</td></tr>`).join('');
  const detail = `
      <div class="panel fill" style="padding:0">
        <div style="padding:14px 16px;border-bottom:1px solid var(--line)">
          <div class="flex sb"><span class="lb" style="margin:0">Chip detail</span><button class="ib" style="width:44px;height:44px">${icon(I.close)}</button></div>
          <div style="font:var(--font-screen-title);letter-spacing:.06em;margin:2px 0 8px;white-space:nowrap;color:var(--amber)">${c.id}</div>
          <div class="flex sb">${res(badge(c))}<span class="sub" style="margin:0">setup v3 · recipe v3</span></div>
        </div>
        <div class="scroll" style="padding:10px 16px;display:flex;flex-direction:column;gap:10px;min-height:0;flex:1;overflow:hidden">
          <div><div class="kv"><span>Now</span><span>Rework · waiting to mount</span></div><div class="kv"><span>Above square at Check-In</span><span>${f1(c.above)} ${UM}</span></div><div class="kv"><span>Latest reading</span><span>${f1(c.last)} ${UM}</span></div></div>
          <div><div class="route"><i class="d"></i><i class="d"></i><i class="c"></i><i></i><i></i></div><div class="route-l"><span>Check-In</span><span class="c">Mount</span><span>G&amp;P</span><span>Final</span><span>Out</span></div></div>
          <button class="btn" style="width:100%">Mount · rework ×1</button>
          <span class="lb" style="margin:0">History</span>
          <div class="tl">
            <div class="e"><div class="w">Today 07:48 · Mina</div><div class="t">Check-In · accepted · ${f1(c.above)} ${UM}</div></div>
            <div class="e"><div class="w">Today 08:05 · Mina</div><div class="t">Mounted on FX-LP-01 · slot 5</div>
              <table class="tbl static" style="margin-top:4px"><thead><tr><th>Pass</th><th class="r">After</th><th class="r">Removed</th><th>By</th></tr></thead><tbody>${passRows}</tbody></table></div>
            <div class="e fl"><div class="w">Today 09:52 · Mina</div><div class="t">Removed after pass 4 · <span class="amb">REWORK</span> · skew over tolerance</div></div>
          </div>
        </div>
      </div>`;
  const body = `
    <div class="col">
      <div class="flex" style="gap:8px">
        <div class="in" style="flex:1;min-width:200px;color:var(--ink-placeholder)">Search chip ID, fixture or reason <span class="unit">${kbd('/')}</span></div>
        <div class="seg"><button class="chip">All ${COUNTS.total}</button><button class="chip on">LPDN2 ${COUNTS.lpdn2}</button><button class="chip">Iceman ${COUNTS.iceman}</button></div>
      </div>
      <div class="flex" style="gap:6px">
        <span class="lb" style="margin:0 4px 0 0">Status</span>
        <button class="chip on">All</button><button class="chip">In progress</button><button class="chip">Rework</button><button class="chip">Done</button><button class="chip">Fail / reject</button>
      </div>
      <div class="panel fill scroll" style="padding:10px 10px 0;overflow:hidden"><div class="ph">${COUNTS.lpdn2} chips<span class="r">Click a header to sort</span></div>
        <table class="tbl dense"><thead><tr><th>Chip ID</th><th>Status</th><th>Where now</th><th class="r">${UM} left</th><th class="sort">Updated<span class="ar">▼</span></th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>
    <div class="col">${detail}</div>`;
  const html = frame({ active: 'chips', back: false, title: 'Chips', sub: `${COUNTS.total} chips · ${COUNTS.lpdn2} LPDN2 · ${COUNTS.iceman} Iceman`, cols: 'minmax(0,1fr) 356px', body,
    actions: `<button class="sec">Export view .xlsx</button>` });
  return board('10', 'Chips table + chip detail', html, {
    what: `<p>Chips as a <b>table</b>: search (/), type and status filters, sortable columns (click a header; Updated ▼ shown). The full chip ID column fits the longest synthetic ID (21 characters) without truncation. Selecting a row opens <b>Chip detail</b> as a right panel, so the list keeps its place.</p>
      <p>The detail shows status, key values, the route bar, the next action for this chip, and the history with every pass and who logged it.</p>`,
    replaces: 'Phone Chips (11) and Chip detail (12).',
    keys: ['/ focuses search; ↑ ↓ move rows; Enter opens detail', 'A scan anywhere on this screen selects that chip', 'Esc closes the detail panel'],
  });
})();

// ================= 11 Setup · Settings =================
const b11 = (() => {
  const laptops = [['DESK-1', 'Arjun', '1 min ago', ''], ['DESK-2', 'Mina · this laptop', 'now', 'cy'], ['DESK-3', 'Sofia', '3 h ago', 'muted']];
  const opRows = OPERATORS.map((o) => `<div class="row" style="padding:0 4px">${av(o.name)}<div class="grow"><div class="t" style="font:var(--font-body-sm)">${o.name}${o.name === 'Jin' ? ' <span class="tag">Owner</span>' : ''}<span class="muted" style="font:var(--font-sub)"> · ${o.last.split(' · ')[0]}</span></div></div><button class="sec sm">Edit</button></div>`).join('');
  const tabs = ['Chip types', 'Recipes', 'Tools &amp; films', 'Sync &amp; backup', 'Operators'].map((t, i) => `<button class="chip${i === 3 ? ' on' : ''}">${t}</button>`).join('');
  const body = `
    <div class="col">
      <div class="panel"><div class="ph">Sync folder<span class="r cy">Box Drive</span></div>
        <label class="lb">Folder on this laptop</label>
        <div class="in" style="font:var(--font-body-sm)">${String.raw`C:\Users\desk2\Box\Chip Tracker\sync`}</div>
        <div class="grid2" style="margin-top:8px"><button class="sec">Change</button><button class="sec">Open folder</button></div>
        <p class="cap" style="margin-top:8px">Each laptop writes only its own change file here. Box Drive copies the files; the app merges the others in. The database itself never sits in Box.</p>
      </div>
      <div class="panel fill"><div class="ph">Laptops · ${laptops.length}<span class="r">Last seen</span></div>
        ${laptops.map(([d, w, t, c]) => `<div class="kv"><span><b class="amb" style="font:var(--font-panel-heading)">${d}</b> <span style="color:var(--ink)">· ${w}</span></span><span class="${c}">${t}</span></div>`).join('')}
        <div class="kv"><span>Changes waiting to send</span><span>0</span></div>
        <div class="kv"><span>Last merge</span><span>Today 10:16</span></div>
      </div>
    </div>
    <div class="col">
      <div class="panel" style="border-color:var(--amber)"><div class="ph">1 sync conflict<span class="tag amb">Needs a choice</span></div>
        <p style="margin:0 0 6px;font:var(--font-body-sm)">FX-LP-01 · pass 4 · slot 6 was fixed on two laptops before they synced.</p>
        <table class="tbl static"><tbody>
          <tr><td class="amb">DESK-2</td><td>Mina 09:58</td><td class="r">24.9 → <b>29.4</b></td></tr>
          <tr><td class="amb">DESK-1</td><td>Arjun 09:59</td><td class="r">24.9 → <b>29.1</b></td></tr>
        </tbody></table>
        <div class="grid2" style="margin-top:10px"><button class="sec">Keep 29.4</button><button class="sec">Keep 29.1</button></div>
        <p class="cap" style="margin-top:6px">Both fixes stay in the edit log.</p>
      </div>
      <div class="panel fill"><div class="ph">Operators · ${OPERATORS.length}<span class="r">Names, not logins</span></div>
        ${opRows}
        <button class="ghost" style="margin-top:8px">+ Add operator</button>
      </div>
    </div>
    <div class="col">
      <div class="panel"><div class="ph">Backup<span class="r cy">Integrity OK</span></div>
        <div class="kv"><span>Last snapshot</span><span>Today 08:12</span></div>
        <div class="kv"><span>Snapshots kept</span><span>10 + weekly</span></div>
        <div class="toggle on"><span>Snapshot on close and before changes</span><span class="knob"></span></div>
        <button class="btn full" style="margin-top:12px">Back up now</button>
        <div class="grid2" style="margin-top:10px"><button class="sec">Copy to…</button><button class="sec">Restore</button></div>
      </div>
      <div class="panel"><div class="ph">Excel</div>
        <button class="ghost" style="width:100%">Export all to .xlsx</button>
        <button class="sec" style="width:100%;margin-top:8px">Import expected chip list</button>
      </div>
      <div class="panel fill"><div class="ph">Who's logging</div>
        <div class="toggle on"><span>Ask again after 30 min idle</span><span class="knob"></span></div>
      </div>
    </div>`;
  const html = frame({ active: 'setup', sync: SYNC.conflict, who: 'Jin', title: 'Setup', sub: 'Sync, operators, backup · DESK-2', cols: 'repeat(3,minmax(0,1fr))', body,
    actions: `<div class="seg tabs">${tabs}</div>` });
  return board('11', 'Setup · sync, operators, backup', html, {
    what: `<p>Setup gets tabs in the title bar; the <b>Sync &amp; backup</b> tab is shown. Left: the <b>Box Drive folder</b> path and the laptops seen in it. Middle: a <b>sync conflict</b> (two laptops fixed the same reading differently) with a one-click choice, and the <b>operators</b> list. Right: backup and Excel as on the phone.</p>
      <p>The top bar sync button turns amber while a conflict is open. Jin is logged in here; editing operators and the sync folder could be limited to the owner.</p>`,
    replaces: 'Phone Setup (17) and Settings (22). Sync and operators are new.',
    keys: ['Ctrl+4 opens Setup; ← → move between tabs'],
  });
})();

// ================= 12 Analyze placeholder =================
const b12 = (() => {
  const pf = STATS.pf;
  const body = `
    <div class="col">
      <div class="panel"><div class="ph">Chip type</div><div class="seg"><button class="chip on">LPDN2</button><button class="chip">Iceman</button></div></div>
      <div class="panel"><div class="ph">View</div>
        ${['Scatter', 'Counts', 'Pass rate'].map((v, i) => `<a class="rs${i === 0 ? ' on' : ''}" style="padding-left:12px">${v}</a>`).join('')}
      </div>
      <div class="panel fill"><div class="ph">Fields</div>
        <label class="lb">X</label><div class="in sel" style="margin-bottom:8px;font:var(--font-body-sm)">Switch point (${UM})</div>
        <label class="lb">Y</label><div class="in sel" style="margin-bottom:8px;font:var(--font-body-sm)">Total time (min)</div>
        <label class="lb">Colour by</label><div class="in sel" style="font:var(--font-body-sm)">Result</div>
      </div>
    </div>
    <div class="col">
      <div class="placeholder" style="flex:1.4"><b>Scatter · switch point vs total time</b><span>Chart area · ECharts · n = ${SCATTER_N} · 30 ± 10 ${UM} band shaded</span><span>Pass circle · fail square</span></div>
      <div class="grid2" style="flex:1">
        <div class="placeholder"><b>Counts · fail events</b><span>Pareto with cumulative % · n = ${STATS.events}</span></div>
        <div class="placeholder"><b>Pass rate by recipe</b><span>${Object.entries(pf).map(([k, v]) => `${k} ${v.rate}% n = ${v.n}`).join(' · ')}</span></div>
      </div>
    </div>
    <div class="col">
      <div class="panel fill"><div class="ph">Readout</div>
        <p class="cap">Hover or click a point to see the chip, its recipe and values here. Click the chip ID to open Chip detail.</p>
        <div class="placeholder mt" style="height:140px"><span>Selected chip · values · open</span></div>
      </div>
    </div>`;
  const html = frame({ active: 'analyze', who: 'Jin', title: 'Analyze', sub: 'Not built yet · layout only · every rate shows n', cols: '260px minmax(0,1fr) 260px', body,
    actions: `<button class="sec">Saved views · 2</button><button class="ghost">+ Save view</button>` });
  return board('12', 'Analyze · layout only', html, {
    what: `<p>Where the charts will go once Analyze is built. Left: chip type, view and field pickers. Saved views sit in the title bar. Centre: the main chart large, the two other views below. Right: a readout for the hovered or clicked point.</p>
      <p>The numbers in the placeholders (n, pass rates) are read from the sample dataset to show what each chart will carry.</p>`,
    replaces: 'Phone Analyze (13, 13b, 13c). Three phone tabs become one page.',
    keys: ['Ctrl+3 opens Analyze'],
  });
})();

// The sync mockups (design/2026-11-28-sync-v1) build their boards from the same frame and pieces.
export { I, UM, av, board, frame, homeBody, icon, kbd, res, tail, um };

export const BOARDS = [b01, b02, b03, b04, b05, b06, b07, b08, b09, b10, b11, b12];
