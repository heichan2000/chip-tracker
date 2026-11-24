/*
 * dc-lite.js: a small, dependency-free renderer for the Chip Tracker design files (*.dc.html).
 * It exists so the screens can be opened locally (by you or by Claude Code) without claude.ai.
 * It supports the subset the design files use:
 *   {{a.b}} holes in text and attributes · <sc-if value> · <sc-for list as> · onClick / onChange
 *   a Component class extending DCLogic with state, setState and renderVals().
 * It re-renders the whole screen on every setState, so inputs commit on change (blur/enter).
 * Reference viewer only: the real app is built in the chosen stack, not with this file.
 */
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch, cb) {
      const p = typeof patch === 'function' ? patch(this.state) : patch;
      this.state = Object.assign({}, this.state, p);
      if (this.__render) this.__render();
      if (cb) cb();
    }
  }
  window.DCLogic = DCLogic;

  const HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g;
  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    const parts = path.split('.');
    let v;
    for (let i = scope.length - 1; i >= 0; i--) { if (scope[i] && parts[0] in scope[i]) { v = scope[i][parts[0]]; break; } }
    for (let i = 1; i < parts.length && v != null; i++) v = v[parts[i]];
    return v;
  }
  function interp(str, scope) { return str.replace(HOLE, (_, p) => { const v = lookup(scope, p); return v == null ? '' : String(v); }); }
  function single(str) { const m = /^\s*\{\{\s*([\w.$]+)\s*\}\}\s*$/.exec(str || ''); return m ? m[1] : null; }

  function renderNodes(nodes, scope, out) { nodes.forEach((n) => renderNode(n, scope, out)); }
  function renderNode(n, scope, out) {
    if (n.nodeType === 3) { out.appendChild(document.createTextNode(interp(n.nodeValue, scope))); return; }
    if (n.nodeType !== 1) return;
    const tag = n.localName;
    if (tag === 'sc-if') {
      const p = single(n.getAttribute('value'));
      if (p ? lookup(scope, p) : false) renderNodes(Array.from(n.childNodes), scope, out);
      return;
    }
    if (tag === 'sc-for') {
      const p = single(n.getAttribute('list')), as = n.getAttribute('as');
      const list = (p && lookup(scope, p)) || [];
      list.forEach((item) => renderNodes(Array.from(n.childNodes), scope.concat([{ [as]: item }]), out));
      return;
    }
    const el = n.namespaceURI === 'http://www.w3.org/2000/svg' ? document.createElementNS(n.namespaceURI, tag) : document.createElement(tag);
    for (const a of Array.from(n.attributes)) {
      const name = a.name;
      if (/^hint-placeholder/.test(name)) continue;
      if (name === 'onclick' || name === 'onchange') {
        const fn = lookup(scope, single(a.value) || '');
        if (typeof fn === 'function') {
          if (name === 'onclick') el.addEventListener('click', (e) => { e.preventDefault(); fn(e); });
          else el.addEventListener('change', (e) => fn(e));
        }
        continue;
      }
      const v = interp(a.value, scope);
      if (name === 'value' && (tag === 'input' || tag === 'select' || tag === 'textarea')) { el.setAttribute('value', v); el.value = v; continue; }
      el.setAttribute(name, v);
    }
    if (tag === 'a' && /\.dc\.html$/.test(n.getAttribute('href') || '')) {
      el.addEventListener('click', (e) => { e.preventDefault(); window.__dcOpen(n.getAttribute('href')); });
    }
    renderNodes(Array.from(n.childNodes), scope, el);
    out.appendChild(el);
  }

  // Load one design file into the page.
  window.__dcLoad = async function (file, mount) {
    const html = await (await fetch(file + '?t=' + Date.now())).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const xdc = doc.querySelector('x-dc');
    const helmet = xdc.querySelector('helmet');
    document.querySelectorAll('[data-dc-helmet]').forEach((e) => e.remove());
    if (helmet) Array.from(helmet.children).forEach((c) => { const k = c.cloneNode(true); k.setAttribute('data-dc-helmet', ''); document.head.appendChild(k); });
    const tpl = Array.from(xdc.childNodes).filter((c) => c !== helmet);
    const sc = doc.querySelector('script[data-dc-script]');
    let props = {};
    try {
      const raw = JSON.parse(sc.getAttribute('data-props') || '{}');
      Object.keys(raw).forEach((k) => { if (k[0] !== '$') props[k] = raw[k].default; });
    } catch (e) {}
    const Component = new Function('DCLogic', sc.textContent + '\nreturn Component;')(DCLogic);
    if (window.__dc && window.__dc.componentWillUnmount) window.__dc.componentWillUnmount();
    const comp = new Component(props);
    comp.__render = () => {
      const vals = comp.renderVals();
      const frag = document.createDocumentFragment();
      renderNodes(tpl, [vals], frag);
      mount.replaceChildren(frag);
    };
    window.__dc = comp;
    comp.__render();
    document.title = (doc.querySelector('title') || {}).textContent || file;
  };
})();
