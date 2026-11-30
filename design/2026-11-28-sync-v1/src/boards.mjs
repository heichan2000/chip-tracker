// Sync screens, boards 13 to 24. Built on the laptop v1 frame and pieces; every number comes from ./data.mjs.
import { I, UM, av, board, frame, homeBody, icon, kbd, res, um } from '../../2026-11-24-laptop-v1/src/boards.mjs';
import {
  CARDS, CARDS_SORTED, COUNTS, DEVICES, IMPORT, KIND, LP_PASSES, ME, OPERATORS, PHONE, SEEN, SETUP_CHIPS, SETUP_HISTORY, STATUS, SYNC_CHIPS, TODAY_LABEL,
  cardAt, chip, f1, headGroups, lid, passAvg, removed, short, standing, timeOf, topLine, when,
} from './data.mjs';

const G = (n) => `<span class="gapm" title="Not in the engine yet: gap G${n}">G${n}</span>`;
const SIDE = 'Engine data';
const TOP = topLine();
/** The laptop frame on the merged sync state: its route counts, Jin logging, the sync line. */
const sframe = (o) => frame({ counts: COUNTS, who: 'Jin', sync: TOP, ...o });

// ---------- shared ----------
const who2 = (e) => `<div class="who2">${av(e.by)}<span><span class="dv">${e.dev}</span> · ${e.by}</span><span class="tm">${when(e.at)}</span></div>`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const SHORT_ACT = { final_pass: 'Pass', final_rework: 'Rework', remove_rework: 'Rework', remove_fail: 'Fail' };
const ACT_CLS = { final_pass: 'ok', final_rework: 'rw', remove_rework: 'rw', remove_fail: 'fl' };
const EFFECT = {
  final_pass: 'Goes to the Check-Out list.',
  final_rework: 'Rework count ×1. Goes to Failed chips to remount.',
  remove_rework: 'Rework count ×1. Waits under Failed chips to remount.',
  remove_fail: 'Fail. Counts in the fail Pareto; no rework.',
};
const devs = (heads) => {
  const ds = [...new Set(heads.map((h) => h.dev))];
  return ds.length > 1 ? `${ds.length} laptops` : ds[0];
};

function cardSummary(c) {
  if (c.kind === 'fork') return c.groups.map((g) => `${SHORT_ACT[g[0].type]} on ${g[0].dev}`).join(' · ');
  if (c.kind === 'deleted') return `Deleted on ${c.del.dev} · logged on ${c.since.dev}`;
  return headGroups(c).map((g) => `${c.setup ? g.show.split(' · ')[0] : c.kind === 'value' ? f1(g.value) : g.value} on ${devs(g.heads)}`).join(' · ');
}
function cardTitle(c) {
  if (c.kind === 'fork' || c.kind === 'deleted') return lid(c.chip);
  if (c.kind === 'value') return c.what;
  return `${c.what} · ${c.field.toLowerCase()}`;
}
function cardState(c) {
  if (c.kind === 'fork' && c.how === 'picks disagree') return '<span class="mk two">Picked two ways</span>';
  if (c.kind === 'fork') return `<span class="mk prov">${SHORT_ACT[c.groups[standing(c)][0].type]} stands</span>`;
  if (c.kind === 'deleted') return '<span class="mk">Delete stands</span>';
  return `<span class="mk prov">${headGroups(c).find((g) => g.shows).show.split(' · ')[0]} shows</span>`;
}

/** The Sync cards screen: list with kind filters on the left, the selected card on the right. */
function cardsScreen(selKey, card, { kindFilter = 'all' } = {}) {
  const n = (k) => CARDS.filter((c) => c.kind === k).length;
  const filters = [['all', `All ${CARDS.length}`], ...Object.entries(KIND).map(([k, v]) => [k, `${v.filter} ${n(k)}`])]
    .map(([k, l]) => `<button class="chip${kindFilter === k ? ' on' : ''}" style="min-width:0;padding:0 9px">${l}</button>`).join('');
  const rows = CARDS_SORTED.filter((c) => kindFilter === 'all' || c.kind === kindFilter).map((c) => `
    <div class="crow${c.key === selKey ? ' on' : ''}"><div class="grow"><span class="ktag">${KIND[c.kind].tag}</span><div class="t">${um(cardTitle(c))}</div><div class="s">${cardSummary(c)}</div></div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px"><span class="w">${when(cardAt(c))}</span>${cardState(c)}</div></div>`).join('');
  const body = `
    <div class="col">
      <div class="flex" style="gap:4px">${filters}</div>
      <div class="panel fill scroll" style="padding:10px 0 0"><div class="ph" style="padding:0 12px">${kindFilter === 'all' ? plural(CARDS.length, 'open card') : `${KIND[kindFilter].filter} · ${n(kindFilter)} of ${CARDS.length}`}<span class="r">Newest first</span></div>${rows}</div>
    </div>
    <div class="col">${card}</div>`;
  return sframe({ active: 'home', back: true, crumb: 'Home › <b>Sync cards</b>', title: 'Sync cards', sub: `${plural(CARDS.length, 'open card')} · logging goes on · each pick syncs to every laptop`, cols: '470px minmax(0,1fr)', body,
    actions: `<button class="sec sm">Sync status</button>` });
}

function cardHead(kindTag, title, sub, mark) {
  return `<div class="flex sb" style="align-items:flex-start;margin-bottom:12px"><div style="min-width:0"><span class="ktag">${kindTag}</span>
    <div style="font:var(--font-screen-title);letter-spacing:.06em;color:var(--amber);white-space:nowrap">${um(title)}</div><div class="sub">${um(sub)}</div></div>${mark}</div>`;
}
const pickNote = 'Your pick is saved as a record of its own. Both sides stay in the history, and every laptop closes this card when it merges your pick.';

// ---------- fork card ----------
function forkCard(c) {
  const win = standing(c);
  const ch = chip(c.chip);
  const sides = c.groups.map((g, i) => {
    const e = g[0];
    const pick = c.picks?.find((p) => p.group === i);
    const mark = i === win ? `<span class="mk prov">${c.picks ? 'Stands · latest pick' : 'Stands until you pick'}</span>` : `<span class="mk cf">Not counted</span>`;
    return `<div class="side${i === win ? ' win' : ''}">
      <div class="flex sb"><span class="act ${ACT_CLS[e.type]}">${um(e.label)}</span></div>
      ${e.reason ? `<div style="font:var(--font-body-sm)">Reason · ${e.reason}</div>` : ''}
      ${g.map((x) => who2(x)).join('')}
      ${pick ? `<div class="who2" style="border-top:1px dashed var(--line-strong);padding-top:8px"><span>Picked by <b style="color:var(--ink)">${pick.by}</b> · ${pick.dev}${G(6)}</span><span class="tm">${when(pick.at)}</span></div>` : ''}
      <div class="then">${c.then ? `Then: ${c.then[i].join(' · ')}${G(6)}` : `If kept: ${EFFECT[e.type]}`}</div>
      <div>${mark}</div>
    </div>`;
  }).join('');
  const mark = c.how === 'picks disagree' ? '<span class="mk two">Picked two ways</span>' : '<span class="mk prov">Provisional</span>';
  const sub = `${ch.type} · two laptops logged different results after ${c.after}`;
  const hint = c.how === 'picks disagree'
    ? `◆ <span>${c.picks.map((p) => `${p.by} picked ${SHORT_ACT[c.groups[p.group][0].type]} on ${p.dev}`).join(' and ')} before their laptops synced. The latest pick stands until a new pick that has seen both closes the card.</span>`
    : `◆ <span>The earliest, <b>${SHORT_ACT[c.groups[win][0].type]}</b> at ${timeOf(c.groups[win][0].at)}, stands until you pick. Keep ${SHORT_ACT[c.groups[1 - win][0].type]}: ${EFFECT[c.groups[1 - win][0].type]}</span>`;
  return `<div class="panel fill">
    ${cardHead(KIND.fork.tag, lid(c.chip), sub, mark)}
    <div class="sides">${sides}</div>
    <div class="hint" style="margin-top:12px">${hint}</div>
    <div class="pick mt" style="padding-top:12px">${c.groups.map((g, i) => `<button class="btn${ACT_CLS[g[0].type] === 'fl' ? ' fail' : ''}">Keep ${SHORT_ACT[g[0].type]} ${kbd(String(i + 1))}</button>`).join('')}</div>
    <p class="cap" style="margin-top:8px">${pickNote}</p>
  </div>`;
}

// ---------- value card ----------
function valueCard(c) {
  const groups = headGroups(c);
  const sides = groups.map((g) => {
    const v = g.value;
    const avg = passAvg(c.pass, { ...LP_PASSES[c.pass], [c.slot]: v });
    return `<div class="side${g.shows ? ' win' : ''}">
      <span class="lb" style="margin:0">Fixed to</span>
      <div class="big">${f1(v)}<small>${UM}</small></div>
      <div style="font:var(--font-body-sm)"><span class="muted" style="text-decoration:line-through">${f1(c.old)}</span>${G(7)} → ${f1(v)} ${UM}</div>
      ${g.heads.map((h) => who2(h)).join('')}
      <div class="then">Removed this pass <b class="cy">−${f1(removed(c.slot, c.pass, v))} ${UM}</b> · pass ${c.pass} average <b class="cy">−${f1(avg)} ${UM}</b></div>
      <div>${g.shows ? '<span class="mk prov">Shows until you pick · latest</span>' : '<span class="mk">Kept in the edit log</span>'}</div>
    </div>`;
  }).join('');
  return `<div class="panel fill">
    ${cardHead(KIND.value.tag, c.what, `${lid(c.chip)} · ${c.field} · the same reading was fixed on two laptops before they synced`, '<span class="mk prov">Provisional</span>')}
    <div class="sides">${sides}</div>
    <div class="hint c" style="margin-top:12px">Picking writes a fix on top of both. Pass ${c.pass}, the next pass and the slot map recalculate on every laptop.</div>
    <div class="pick mt" style="padding-top:12px">${groups.map((g, i) => `<button class="btn">Keep ${f1(g.value)} ${kbd(String(i + 1))}</button>`).join('')}</div>
    <p class="cap" style="margin-top:8px">${pickNote}</p>
  </div>`;
}

// ---------- register card ----------
function registerCard(c) {
  const groups = headGroups(c);
  const big = (g) => (c.setup ? g.show.split(' · ')[0] : String(g.value));
  const sides = groups.map((g) => `<div class="side${g.shows ? ' win' : ''}">
      <span class="lb" style="margin:0">${c.setup ? g.show.split(' · ')[1] : c.field}</span>
      <div class="big">${big(g)}${c.setup ? '' : '<small>slots</small>'}</div>
      ${g.heads.length > 1 ? `<div class="who2">${av(g.heads[0].by)}<span><span class="dv">${g.heads.map((h) => h.dev).join(', ')}</span> · ${g.heads[0].by}</span><span class="tm">${when(g.heads[0].at, { time: false })}</span></div>` : who2(g.heads[0])}
      ${c.setup ? `<div class="then">Chips logged with it <b style="color:var(--ink)">${SETUP_CHIPS[g.value]}</b> · they keep it either way</div>` : ''}
      <div>${g.shows ? '<span class="mk prov">Shows until you pick · latest</span>' : '<span class="mk">Kept · not current</span>'}</div>
    </div>`).join('');
  const history = c.setup ? `<div style="margin-top:12px"><span class="lb">${c.what} setup history · both v1s are kept</span>
      <table class="tbl static"><thead><tr><th>Version</th><th>Made on</th><th class="r">When</th></tr></thead><tbody>
      ${SETUP_HISTORY.map((h) => `<tr><td class="amb">${h.v}</td><td>${h.from}</td><td class="r m">${when(h.at, { time: false })}</td></tr>`).join('')}
      </tbody></table></div>` : '';
  const hint = c.setup
    ? ''
    : `<div class="hint c" style="margin-top:12px">FX-LP-02 has ${c.runs ? plural(c.runs, 'run') : 'no runs'}, so neither choice changes logged data. A run started later uses the kept slot count.</div>`;
  const label = (g) => (c.setup ? `Keep ${g.heads[0].dev === "Jin's phone" ? 'phone' : 'template'} ${g.show.split(' · ')[0]}` : `Keep ${g.value} slots`);
  return `<div class="panel fill">
    ${cardHead(KIND.register.tag, `${c.what} · ${c.field.toLowerCase()}`, c.setup ? `${c.what} · two devices each saved a different current setup` : `${c.chipType} fixture · made on two devices with different slot counts`, '<span class="mk prov">Provisional</span>')}
    <div class="sides">${sides}</div>
    ${history}${hint}
    <div class="pick mt" style="padding-top:12px">${groups.map((g, i) => `<button class="btn">${label(g)} ${kbd(String(i + 1))}</button>`).join('')}</div>
    <p class="cap" style="margin-top:8px">${c.setup ? 'New check-ins use the version you keep. Both versions and every chip stay as they are.' : pickNote}</p>
  </div>`;
}

// ---------- deleted card ----------
function deletedCard(c) {
  const ch = chip(c.chip);
  return `<div class="panel fill">
    ${cardHead(KIND.deleted.tag, lid(c.chip), `${ch.type} · deleted on one laptop while another logged on it`, '<span class="mk">Delete stands</span>')}
    <div class="sides">
      <div class="side win"><span class="act fl">Deleted</span>${who2(c.del)}<div class="then">It had seen up to: ${c.del.headWas}</div><div><span class="mk prov">Stands · chip hidden</span></div></div>
      <div class="side"><span class="act ok">Logged after</span><div style="font:var(--font-body-sm)">${c.since.label}</div>${who2(c.since)}<div class="then">${c.since.dev} had not merged the delete yet.</div><div><span class="mk">Kept in the history</span></div></div>
    </div>
    <div class="hint" style="margin-top:12px">◆ <span>Restore brings the chip back with every record, the check-out included. Keep deleted hides it again; nothing is erased either way.</span></div>
    <div class="pick mt" style="padding-top:12px"><button class="btn">Restore ${kbd('1')}</button><button class="btn fail">Keep deleted ${kbd('2')}</button></div>
    <p class="cap" style="margin-top:8px">${pickNote}</p>
  </div>`;
}

const CARD_FN = { fork: forkCard, value: valueCard, register: registerCard, deleted: deletedCard };
const cardBoard = (id, title, key, what, gaps, extra = {}) => {
  const c = CARDS.find((x) => x.key === key);
  return board(id, title, cardsScreen(key, CARD_FN[c.kind](c), extra), {
    what, sideLabel: SIDE,
    replaces: `<code>syncCards()</code> row: <b>kind</b> ${c.kind}, <b>detail</b> ${c.kind === 'fork' ? 'groups of sides (type, reason, run, slot, at, device, operator), chosen, how' : c.kind === 'deleted' ? 'the head the delete saw, the head now, who deleted' : 'heads (value, at, device, operator)'}. <code>resolveCard(key, choice)</code> takes ${c.kind === 'deleted' ? '<b>restore</b> or <b>keep</b>' : 'one choice per side'}.`,
    keys: ['1 / 2 pick a side, Enter confirms', '↑ ↓ move through the list', 'Esc back to Home'],
    gaps,
  });
};

// ================= 13 Sync status panel =================
const b13 = (() => {
  const s = STATUS;
  const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
  const fileRow = (f, tag, text) => `<div class="kv"><span><b class="amb" style="font:var(--font-panel-heading)">${f.dev}</b> <span style="color:var(--ink)">rows ${f.from} to ${f.to}</span></span><span class="tag ${tag}">${text}</span></div>`;
  const overlay = `<div class="scrim" style="right:var(--drawer-w)"></div>
    <aside class="drawer">
      <div class="dh"><div style="flex:1"><h3>Sync status</h3><div class="sub">${ME.label} · Box folder found · ${plural(SEEN.length - 1, 'other device')}</div></div><button class="ib">${icon(I.close)}</button></div>
      <div class="db" style="gap:12px">
        <div class="flex" style="gap:8px"><button class="btn" style="flex:1">Sync now ${kbd('F5')}</button><button class="sec" style="flex:1;height:52px">${plural(s.cards, 'sync card')} →</button></div>
        <div>
          ${kv(`Last publish${G(3)}`, when(s.lastPublish))}
          ${kv(`Last merge${G(3)}`, when(s.lastMerge))}
          ${kv('Rows waiting for Box', `${s.waitingForBox} <span class="muted">· go out within 30 s</span>`)}
          ${kv('Rows waiting for earlier rows', `${s.parked}`)}
        </div>
        <div><span class="lb">Files</span>
          ${s.held.map((f) => fileRow(f, 'amb', 'Update this laptop')).join('')}
          ${s.waiting.map((f) => fileRow(f, '', 'Waiting for Box')).join('')}
          ${s.damaged.map((f) => fileRow(f, '', "Can't be read")).join('')}
          ${kv('Not sync files · ignored', `${s.ignored} <span class="muted">· Box conflict copies</span>`)}
        </div>
        <div><span class="lb">Missing rows</span>
          ${s.gaps.map((g) => `<div class="hint" style="margin-bottom:6px">◆ <span>Waiting for ${g.dev} rows ${g.from} to ${g.to}. <b>Export everything</b> on the phone fills it.</span></div>`).join('')}
          <div class="hint">◆ <span>Another device's clock is ${s.filesAheadMin} min ahead of this one.</span></div>
        </div>
      </div>
      <div class="df"><button class="sec sm" style="flex:1">Setup › Sync</button><button class="sec sm" style="flex:1">Publish everything I hold</button></div>
    </aside>`;
  const html = sframe({ active: 'home', title: 'Home', sub: `${TODAY_LABEL} · 2 fixtures running · ${SEEN.filter((d) => d.kind === 'laptop').length} laptops`, cols: '300px minmax(0,1fr) 360px', body: homeBody(COUNTS), overlay });
  return board('13', 'Sync status · top bar and panel', html, {
    what: `<p>The top-bar button sums sync up in one line: <b>${TOP.text}</b>. It is amber while a card is open or the laptop needs attention, cyan with the last merge time when all is well, grey when the Box folder is missing. Clicking it opens this <b>side panel</b> over the current screen instead of leaving it.</p>
      <p>Every state is shown at once here for review: a file held for a newer app, one waiting for Box, rows waiting for earlier rows, a lost phone file and a clock warning. Nothing in the panel blocks logging. <b>Sync now</b> publishes and reads at once; the app also does it every 30 s.</p>`,
    sideLabel: SIDE,
    replaces: '<code>syncStatus()</code>: outbox − publishedTo, parked, cards, waiting, held, damaged, ignored, gaps, filesAheadMs. <code>syncNow()</code>, <code>publishEverything()</code>. File device and range come from the file name.',
    keys: ['F5 or Sync now: publish and read', 'Esc closes the panel'],
    gaps: ['G1 device labels (every device name on these boards)', 'G3 last publish and last merge times'],
  });
})();

// ================= 14 Setup › Sync =================
const SETUP_TABS = (on) => `<div class="seg tabs">${['Chip types', 'Recipes', 'Tools &amp; films', 'Sync', 'Backup', 'Operators'].map((t) => `<button class="chip${t === on ? ' on' : ''}">${t}</button>`).join('')}</div>`;
function syncTab() {
  const s = STATUS;
  const devRow = (d) => `<div class="row" style="min-height:52px;padding:4px"><div class="grow"><div class="t"><b class="amb" style="font:var(--font-panel-heading)">${d.label}</b> <span class="muted" style="font:var(--font-sub)">· ${d.me ? 'this laptop' : d.kind === 'phone' ? 'by file' : 'Box folder'}</span></div><div class="s">${d.me ? 'Published' : d.kind === 'phone' ? `Imported on ${d.relay}` : 'Last file'} ${when(d.last)} · ${d.rows} rows</div></div></div>`;
  const ops = OPERATORS.map((o) => `<div class="kv"><span style="color:var(--ink)">${o.name}${o.name === 'Jin' ? ' <span class="tag">Owner</span>' : ''}</span><span class="muted" style="font:var(--font-sub)">${o.last.split(' · ')[0]}</span></div>`).join('');
  const li = (t) => `<li style="margin-bottom:4px">${t}</li>`;
  return `
    <div class="col">
      <div class="panel"><div class="ph">Box folder<span class="r cy">Found</span></div>
        <label class="lb">Folder on this laptop${G(2)}</label>
        <div class="in" style="font:var(--font-body-sm)">${s.path}</div>
        <div class="grid2" style="margin-top:8px"><button class="sec">Change…</button><button class="sec">Open folder</button></div>
        <p class="cap" style="margin-top:8px">Pick the team's Box Drive folder on every laptop. Each device writes only its own files in it; the database stays on this laptop.</p>
      </div>
      <div class="panel fill"><div class="ph">This laptop</div>
        <label class="lb">Label · shown on every record${G(1)}</label>
        <div class="in focus">${ME.label}<span class="caret"></span></div>
        <p class="cap" style="margin:8px 0">Starts as the Windows computer name. Records show “Mina · ${ME.label}”.</p>
        <div class="kv"><span>Device id</span><span>${short(ME.id)}</span></div>
        <div class="kv"><span>Rows written here</span><span>${s.outbox}</span></div>
      </div>
    </div>
    <div class="col">
      <div class="panel"><div class="ph">Devices · ${DEVICES.length}${G(4)}<span class="r">Read by this laptop</span></div>${SEEN.map(devRow).join('')}</div>
      <div class="panel fill"><div class="ph">Sync</div>
        <button class="btn full">Sync now ${kbd('F5')}</button>
        <button class="sec" style="width:100%;margin-top:8px">Import a phone file…</button>
        <button class="sec" style="width:100%;margin-top:8px">Publish everything I hold</button>
        <p class="cap" style="margin-top:8px">Publish everything writes one file with every record on this laptop, for a deleted folder or a new laptop.</p>
      </div>
    </div>
    <div class="col">
      <div class="panel"><div class="ph">What syncs</div>
        <span class="lb">To the Box folder</span>
        <ul class="cap" style="margin:0 0 8px;padding-left:18px;color:var(--ink-2)">${li('Chips, every logged value, passes and fixes')}${li('Setups, recipes, fixtures, tools and films')}${li('Operator names and device labels')}${li('Photo records, so others see “Photo on DESK-2”')}</ul>
        <span class="lb">Stays on this laptop</span>
        <ul class="cap" style="margin:0;padding-left:18px;color:var(--ink-2)">${li('Photo files')}${li('Settings: motion, vibrate, check-out default')}${li('Snapshots and the database file')}</ul>
      </div>
      <div class="panel fill"><div class="ph">Operators · ${OPERATORS.length}<span class="r">Manage in Operators</span></div>${ops}</div>
    </div>`;
}
const b14 = board('14', 'Setup › Sync', sframe({ active: 'setup', title: 'Setup', sub: `Sync · ${ME.label}`, cols: 'repeat(3,minmax(0,1fr))', body: syncTab(), actions: SETUP_TABS('Sync') }), {
  what: `<p>Board 11's <b>Sync &amp; backup</b> tab splits in two: <b>Sync</b> (shown) and <b>Backup</b> (board 11's backup and Excel panels, unchanged). Sync needs the room. Left: the <b>Box folder</b> and <b>this laptop's label</b>. Middle: every <b>device</b> this laptop reads, Jin's phone included, and the three actions. Right: <b>what syncs</b> and what stays here, and the operators, who sync by name.</p>
    <p>The conflict that board 11 showed here moves to the Sync cards list (boards 16 to 21).</p>`,
  sideLabel: SIDE,
  replaces: '<code>syncStatus()</code> outbox, <code>syncNow()</code>, <code>importSyncFile()</code>, <code>publishEverything()</code>, <code>operators()</code>. Device ids and row counts are in <code>sync_applied</code>.',
  keys: ['Ctrl+4 opens Setup; ← → move between tabs', 'F5 syncs now from any screen'],
  gaps: ['G1 device label: no table, file or command holds it', 'G2 folder path, a missing-folder state, and a command to pick the folder', 'G4 devices read, with their last file time'],
});

// ================= 15 Home · sync count and banner =================
const b15 = (() => {
  const held = STATUS.held[0];
  const banner = `<div class="banner"><b>Update this laptop</b><span class="grow">A file from ${held.dev} (rows ${held.from} to ${held.to}) needs a newer Chip Tracker. Its rows wait; everything else syncs.</span><button class="sec sm">How to update</button></div>`;
  const extra = `<div class="panel tight"><div class="row" style="border:none;padding:0"><div style="width:44px;text-align:center"><div style="font:var(--font-count-lead);color:var(--amber)">${CARDS.length}</div><div style="font:var(--font-unit-display);letter-spacing:var(--tracking-unit-display);color:var(--ink-muted);margin-top:4px">CARDS</div></div><div class="grow"><div class="t">Sync cards <span class="muted" style="font:var(--font-sub)">· for Jin</span></div><div class="s">Two devices disagree · logging goes on</div></div><span class="go">→</span></div></div>`;
  const html = sframe({ active: 'home', who: 'Mina', title: 'Home', sub: `${TODAY_LABEL} · 2 fixtures running · ${SEEN.filter((d) => d.kind === 'laptop').length} laptops`, cols: '300px minmax(0,1fr) 360px', body: homeBody(COUNTS, extra), banner });
  return board('15', 'Home · sync card count and update banner', html, {
    what: `<p><b>Sync cards</b> sit at the end of <b>Waiting for you</b>, below their own divider, with the open count. Clicking opens the list (board 16). Mina sees it too, but the subtitle says logging goes on: an open card never blocks work.</p>
      <p>The amber <b>banner</b> appears only for something this laptop must fix itself: a file that needs a newer app, or a Box folder that is gone. The route counts already use the provisional results (ICE-0136 counts under Check-Out; the deleted ICE-0127 is not counted).</p>`,
    sideLabel: SIDE,
    replaces: '<code>syncStatus()</code> cards and held. Route counts from the merged chips.',
    keys: ['Tab reaches the Sync cards row; Enter opens it'],
    gaps: ['G1 the device in the banner'],
  });
})();

// ================= 16 to 21 cards =================
const b16 = cardBoard('16', 'Sync card · two outcomes', CARDS[0].key, `
  <p>Arjun passed ICE-0136 at Final inspection on DESK-1; Sofia, whose laptop had not synced, logged Rework on DESK-3. Both sides show the device, operator and time. The earliest (Pass) stands and counts until someone picks; the other side is kept and marked <b>not counted</b>.</p>
  <p>The list on the left is the whole Sync cards screen: kind filters with counts, newest first, and each row's provisional result.</p>`, ['G1 device labels', 'G5 the card holds ids; the screen needs chip code, operator and device names', 'G6 what followed on each side']);
const b17 = cardBoard('17', 'Sync card · fixed two ways', CARDS[2].key, `
  <p>The same reading was fixed on two laptops: Mina typed 29.4 on DESK-2, Arjun typed 29.1 on DESK-1. For each side the card shows what the pass would look like: the removal and the pass average. The latest fix shows until someone picks.</p>
  <p>This replaces board 11's inline conflict, with the same two Keep buttons.</p>`, ['G1 device labels', 'G5 fixture, pass, slot and field names', 'G7 the value both fixes replaced'], { kindFilter: 'value' });
const b18 = cardBoard('18', 'Sync card · two values', CARDS[3].key, `
  <p>A value people set, here FX-LP-02's slot count, was saved differently on two devices: 4 slots on DESK-1, 6 on Jin's phone. The latest shows until someone picks. The same card covers a chip name, a fixture label or a choice label typed two ways (case and spacing alone never make a card).</p>`, ['G1 device labels', 'G5 fixture label and field name']);
const b19 = cardBoard('19', 'Sync card · picked two ways', CARDS[1].key, `
  <p>Two people resolved the same card before their laptops synced: Arjun picked Fail on DESK-1, Jin picked Rework on DESK-2. Both picks are kept and the card stays open. The latest pick (Rework) stands until a new pick, made after both have arrived, closes it.</p>`, ['G6 the picks: who picked which side, where and when']);
const b20 = cardBoard('20', 'Sync card · two LPDN2 setups', CARDS[4].key, `
  <p>Jin's answer 2: the phone's LPDN2 setup and the laptops' template v1 meet once, and a card asks which one is current. The three laptops made the same template v1, so they are one side. The history keeps both v1s with where they were made. Picking changes only what new check-ins use; every chip keeps its version.</p>
  <p>In these boards the laptops' chips use template v1; boards 04 to 10 say v3 because they were drawn from the phone sample data.</p>`, ['G1 device labels', 'G5 setup version numbers and chip counts per version'], { kindFilter: 'register' });
const b21 = cardBoard('21', 'Sync card · deleted, then logged', CARDS[5].key, `
  <p>Jin deleted ICE-0127 on DESK-2 at 08:10. DESK-1 had not merged the delete, and Arjun checked the chip out there at 08:12. The delete stands, so the chip is hidden, until someone picks <b>Restore</b> or <b>Keep deleted</b>.</p>`, ['G1 device labels', 'G5 what the delete had seen and what was logged after: the card holds event ids']);

// ================= 22 Chip detail · timeline marks =================
const b22 = (() => {
  const ice = SYNC_CHIPS.filter((c) => c.type === 'Iceman').sort((a, b) => (b.when.startsWith('Today') - a.when.startsWith('Today')) || b.when.localeCompare(a.when)).slice(0, 9);
  const badge = (c) => ({ final: ['FINAL', 'run'], mes: ['CHECK-OUT', 'wait'], run: ['IN PROGRESS', 'run'], done: ['CHECKED OUT', 'pass'], scrap: ['FAIL', 'fail'] })[c.st];
  const withCard = new Set(CARDS.filter((c) => c.chip).map((c) => c.chip));
  const rows = ice.map((c) => `<tr class="${c.short === 'ICE-0136' ? 'sel' : ''}"><td class="id">${c.id}</td><td>${res(badge(c))}</td><td>${withCard.has(c.short) ? '<span class="mk card">Card</span>' : ''}</td><td class="m">${c.when.replace('Today ', '')}</td><td class="m">${c.by}</td></tr>`).join('');
  const c = chip('ICE-0136');
  const card = CARDS[0];
  const [pass] = card.groups[0];
  const [rw] = card.groups[1];
  const ev = (cls, at, by, d, text, m = '') => `<div class="e ${cls}"><div class="w">${when(at)} · ${by} · ${d}</div><div class="t">${um(text)}</div>${m ? `<div class="m">${m}</div>` : ''}</div>`;
  const detail = `
      <div class="panel fill" style="padding:0">
        <div style="padding:14px 16px;border-bottom:1px solid var(--line)">
          <div class="flex sb"><span class="lb" style="margin:0">Chip detail</span><button class="ib">${icon(I.close)}</button></div>
          <div style="font:var(--font-screen-title);letter-spacing:.06em;margin:2px 0 8px;white-space:nowrap;color:var(--amber)">${c.id}</div>
          <div class="flex sb">${res(['CHECK-OUT', 'wait'])}<span class="mk card">Sync card · provisional</span></div>
        </div>
        <div class="scroll" style="padding:10px 16px;display:flex;flex-direction:column;gap:10px;min-height:0;flex:1;overflow:hidden">
          <div class="grid2"><button class="btn" style="padding:0 12px">✓ Check out</button><button class="sec">Open card</button></div>
          <span class="lb" style="margin:0">History${G(8)}</span>
          <div class="tl">
            ${ev('', '2026-12-07 06:55', 'Arjun', 'DESK-1', `Check-In · accepted · ${f1(c.above)} µm`)}
            ${ev('', '2026-12-07 07:05', 'Arjun', 'DESK-1', 'Mounted on FX-ICE-02 · slot 4 · 8 passes')}
            ${ev('', '2026-12-07 10:15', 'Arjun', 'DESK-1', 'Removed after pass 8 · STAND BY')}
            ${ev('dup', '2026-12-07 10:16', 'Sofia', 'DESK-3', 'Removed after pass 8 · STAND BY', '<span class="mk dup">Duplicate</span> Same as Arjun’s · counted once')}
            ${ev('pv', pass.at, pass.by, pass.dev, pass.label, '<span class="mk prov">Provisional</span> Stands until a pick')}
            ${ev('cf', rw.at, rw.by, rw.dev, `${rw.label} · ${rw.reason.toLowerCase()}`, '<span class="mk cf">Conflict</span> Not counted unless picked')}
          </div>
        </div>
      </div>`;
  const body = `
    <div class="col">
      <div class="flex" style="gap:8px"><div class="in" style="flex:1;min-width:200px;color:var(--ink-placeholder)">Search chip ID, fixture or reason <span class="unit">${kbd('/')}</span></div>
        <div class="seg"><button class="chip">All ${COUNTS.total}</button><button class="chip">LPDN2 ${COUNTS.lpdn2}</button><button class="chip on">Iceman ${COUNTS.iceman}</button></div></div>
      <div class="flex" style="gap:6px"><span class="lb" style="margin:0 4px 0 0">Status</span><button class="chip on">All</button><button class="chip">In progress</button><button class="chip">Done</button><button class="chip">Has a sync card</button></div>
      <div class="panel fill scroll" style="padding:10px 10px 0"><div class="ph">${COUNTS.iceman} chips<span class="r">Newest first</span></div>
        <table class="tbl dense"><thead><tr><th>Chip ID</th><th>Status</th><th>Sync</th><th class="sort">Updated<span class="ar">▼</span></th><th>By</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>
    <div class="col">${detail}</div>`;
  const html = sframe({ active: 'chips', title: 'Chips', sub: `${COUNTS.total} chips · ${COUNTS.lpdn2} LPDN2 · ${COUNTS.iceman} Iceman`, cols: 'minmax(0,1fr) 420px', body });
  return board('22', 'Chip detail · timeline marks', html, {
    what: `<p>The history shows every event from every laptop. A <b>duplicate</b> (the same Stand By logged on two laptops) gets a hollow marker and is counted once. The <b>provisional</b> side of an open card gets a ringed marker, and the other side a red hollow marker: <b>conflict, not counted</b>. Each entry names the operator and the device.</p>
      <p>The chip's badge, route counts and next action use the provisional result, so Check out still works. The Chips table gets a <b>Sync</b> column and a <b>Has a sync card</b> filter.</p>`,
    sideLabel: SIDE,
    replaces: '<code>chip_events.merge_state</code> (applied, duplicate, conflict, waiting) is computed by the fold and already used by counts. <code>chipDetail()</code> does not expose it yet.',
    keys: ['Enter on a marked entry opens its card'],
    gaps: ['G8 timeline entries need merge state, device and event id'],
  });
})();

// ================= 23 Import a phone file =================
const b23 = (() => {
  const im = IMPORT;
  const stat = (n, l) => `<div class="stat"><div class="big-n">${n}</div><span class="lb">${l}</span></div>`;
  const gap = STATUS.gaps.find((g) => g.dev === im.dev);
  const overlay = `<div class="scrim" style="right:var(--drawer-w)"></div>
    <aside class="drawer">
      <div class="dh"><div style="flex:1"><h3>Import a phone file</h3><div class="sub">${im.name}</div></div><button class="ib">${icon(I.close)}</button></div>
      <div class="db" style="gap:12px">
        <div class="flex sb"><span style="font:var(--font-panel-heading);letter-spacing:var(--tracking-panel-heading);color:var(--cyan)">✓ IMPORTED</span><span class="sub" style="margin:0">${when(im.at)}</span></div>
        <div class="steps">
          <div class="st"><i>✓</i>File checked · whole and readable<span class="r">from ${im.dev}${G(9)}</span></div>
          <div class="st"><i>✓</i>Snapshot taken<span class="r">pre-import</span></div>
          <div class="st"><i>✓</i>Copied to Box for the other laptops<span class="r">relay</span></div>
          <div class="st"><i>✓</i>Merged in one step</div>
        </div>
        <div class="grid3">${stat(im.rows, `Rows ${im.from} to ${im.to}${G(9)}`)}${stat(`+${im.cardsAfter - im.cardsBefore}`, 'New sync card')}${stat(im.parkedAfter - im.parkedBefore, 'Rows waiting')}</div>
        <div class="hint">◆ <span>Still missing from ${im.dev}: rows ${gap.from} to ${gap.to}. Nothing waits on them. On the phone, <b>Export everything</b> and import that file to fill the gap.</span></div>
        <div><span class="lb">Other results</span>
          <div class="kv"><span>Already imported</span><span class="muted" style="font:var(--font-sub)">Nothing to do · Box copy checked</span></div>
          <div class="kv"><span>Needs a newer app</span><span class="muted" style="font:var(--font-sub)">Held · Update this laptop</span></div>
          <div class="kv"><span>Can't be merged</span><span class="muted" style="font:var(--font-sub)">Nothing changed · error shown</span></div>
        </div>
      </div>
      <div class="df"><button class="sec">Import another…</button><span style="flex:1"></span><button class="btn">Open sync cards</button></div>
    </aside>`;
  const html = sframe({ active: 'setup', title: 'Setup', sub: `Sync · ${ME.label}`, cols: 'repeat(3,minmax(0,1fr))', body: syncTab(), actions: SETUP_TABS('Sync'), overlay });
  return board('23', 'Import a phone file', html, {
    what: `<p><b>Setup › Sync › Import a phone file…</b> opens the Windows file picker; Jin picks the <code>.ctsync</code> file from the USB cable or drive. The side panel then shows the four steps the engine runs and the result: rows applied, new sync cards, rows still waiting for earlier rows.</p>
      <p>It also says what is still missing from the phone. Here the earlier phone file (rows ${gap.from} to ${gap.to}) was on a lost USB drive; Export everything on the phone fills it. Importing the same file twice is safe and says so.</p>`,
    sideLabel: SIDE,
    replaces: '<code>importSyncFile(bytes)</code> returns applied, already imported, held or error. New cards and waiting rows come from <code>syncStatus()</code> before and after; the missing range from its gaps.',
    keys: ['Enter on Import a phone file opens the picker', 'Esc closes the panel'],
    gaps: ['G9 import result: the file\'s device, row range and count'],
  });
})();

// ================= 24 Phone · Export for the laptops =================
const b24 = (() => {
  const p = PHONE;
  const tab = (label, d, on = false) => `<a class="tab${on ? ' on' : ''}">${icon(d)}${label}</a>`;
  const html = `<div class="phone">
    <div class="hz"></div>
    <header class="bar"><button class="ib" aria-label="Back">${icon(I.back)}</button><div class="tt"><h1>Settings</h1><div class="sub">Sync, backup, export, scanner</div></div></header>
    <main class="body">
      <section class="panel"><div class="ph">Sync with the laptops<span class="r cy">By file</span></div>
        <div class="kv"><span>Last export${G(3)}</span><span>${when(p.lastExport)}</span></div>
        <div class="kv"><span>New since then</span><span><b class="amb">${p.since}</b> rows</span></div>
        <div style="margin:10px 0 4px"><span class="lb">In the next file${G(10)}</span>
          ${p.next.map(([k, n]) => `<div class="flex sb" style="font:var(--font-sub);color:var(--ink-2);min-height:22px"><span>${k}</span><span>${n}</span></div>`).join('')}
        </div>
        <button class="btn full" style="margin-top:10px">Export changes · ${p.since} rows</button>
        <button class="sec" style="margin-top:8px">Export everything · ${p.outbox} rows</button>
        <p class="cap" style="margin-top:10px">Saves a file for a laptop to import in Setup › Sync. Use a USB cable or drive. Export everything when a laptop says rows from this phone are missing.</p>
      </section>
      <section class="panel"><div class="ph">Backup<span class="r cy">Integrity OK</span></div>
        <div class="kv"><span>Last snapshot</span><span>Today 08:12</span></div>
      </section>
    </main>
    <div class="toast" style="border-left-color:var(--cyan)"><span>✓ Saved ${p.file}</span></div>
    <nav class="tabbar">${tab('Home', I.home)}${tab('Chips', I.chips)}${tab('Analyze', I.analyze)}${tab('Setup', I.setup, true)}</nav>
  </div>`;
  return { ...board('24', 'Phone · export for the laptops', html, {
    what: `<p>On Jin's phone, <b>Settings</b> gets a <b>Sync with the laptops</b> panel at the top. It shows when the phone last exported and how many rows are new since, split by kind, then <b>Export changes</b> (the share sheet saves the file) and <b>Export everything</b>.</p>
      <p>The export only counts once the file is saved: cancel the share sheet and the rows stay new. The toast shows the file name the engine writes. Laptop to phone is not in v1, so the phone shows nothing from the laptops.</p>`,
    sideLabel: SIDE,
    replaces: '<code>syncStatus()</code> outbox − exportedTo (rows since the last export) and outbox (everything). <code>exportSyncFile({ everything, save })</code> names the file and returns rows.',
    keys: [],
    gaps: ['G3 last export time', 'G10 rows by kind before saving'],
  }), size: [390, 844] };
})();

export const BOARDS = [b13, b14, b15, b16, b17, b18, b19, b20, b21, b22, b23, b24];
