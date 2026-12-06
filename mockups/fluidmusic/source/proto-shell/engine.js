/* FluidMusic prototype: a tiny template renderer.
   Templates use {{path}} holes, <sc-if>, <sc-for> and <dc-import>.
   Each app is a class with state, setState() and renderVals(). */
(function () {
  const WHOLE = /^\{\{\s*([\w$.]+)\s*\}\}$/;
  const ANY = /\{\{\s*([\w$.]+)\s*\}\}/g;
  const PROPS = { value: 1, checked: 1, disabled: 1, selected: 1 };

  function lookup(path, scopes) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    const parts = path.split('.');
    let v;
    let found = false;
    for (const sc of scopes) {
      if (sc && Object.prototype.hasOwnProperty.call(sc, parts[0])) { v = sc[parts[0]]; found = true; break; }
    }
    if (!found) return undefined;
    for (let i = 1; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function interp(str, scopes) {
    return str.replace(ANY, (_, p) => { const v = lookup(p, scopes); return v == null ? '' : String(v); });
  }
  function evType(el, name) {
    const n = name.slice(2).toLowerCase();
    if (n === 'doubleclick') return 'dblclick';
    if (n === 'change') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (el.tagName === 'INPUT' && t !== 'checkbox' && t !== 'radio' && t !== 'file') return 'input';
      if (el.tagName === 'TEXTAREA') return 'input';
      return 'change';
    }
    return n;
  }
  function bind(el) {
    if (!el.__h) return;
    el.__b = el.__b || {};
    for (const t in el.__h) {
      if (el.__b[t]) continue;
      el.__b[t] = true;
      el.addEventListener(t, (e) => { const f = el.__h && el.__h[t]; if (typeof f === 'function') f(e); });
    }
  }
  function applyProps(el, p) {
    for (const k in p) {
      const v = p[k];
      if (k === 'value') { const s = v == null ? '' : String(v); if (el.value !== s) el.value = s; }
      else if (el[k] !== !!v) el[k] = !!v;
    }
  }
  function morph(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.replaceWith(b); return; }
    if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    if (a.__comp || b.__comp) { if (a.__comp !== b.__comp) a.replaceWith(b); return; }
    for (const at of Array.from(a.attributes)) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
    for (const at of Array.from(b.attributes)) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    a.__h = b.__h; bind(a);
    if (b.__p) applyProps(a, b.__p);
    const ac = Array.from(a.childNodes), bc = Array.from(b.childNodes);
    for (let i = 0; i < bc.length; i++) { if (i < ac.length) morph(ac[i], bc[i]); else a.appendChild(bc[i]); }
    for (let i = bc.length; i < ac.length; i++) ac[i].remove();
  }

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(o) {
      const patch = typeof o === 'function' ? o(this.state, this.props) : o;
      this.state = Object.assign({}, this.state, patch);
      if (this.__host) this.__host.schedule();
    }
    forceUpdate() { if (this.__host) this.__host.schedule(); }
  }

  const registry = {};
  class Host {
    constructor(name, props) {
      const def = registry[name];
      this.tpl = document.getElementById(def.tpl);
      this.inst = new def.cls(props || {});
      this.inst.__host = this;
      this.kids = new Map();
      this.pending = false;
      this.el = null;
    }
    mount(container) {
      this.el = this.build();
      this.attach();
      container.appendChild(this.el);
      if (this.inst.componentDidMount) this.inst.componentDidMount();
      return this;
    }
    unmount() {
      for (const k of this.kids.values()) k.unmount();
      this.kids.clear();
      if (this.inst.componentWillUnmount) this.inst.componentWillUnmount();
      this.inst.__host = null;
    }
    schedule() {
      if (this.pending || !this.el) return;
      this.pending = true;
      requestAnimationFrame(() => { this.pending = false; if (this.inst.__host) { morph(this.el, this.build()); this.attach(); } });
    }
    attach() {
      for (const ph of this.el.querySelectorAll('x-comp')) {
        const kid = ph.__comp;
        if (kid && kid.el.parentNode !== ph) { ph.appendChild(kid.el); kid.attach(); }
      }
    }
    build() {
      let vals;
      try { vals = this.inst.renderVals(); } catch (err) { console.error(err); vals = {}; }
      this.seen = new Set();
      const root = document.createElement('div');
      root.style.display = 'contents';
      this.walk(this.tpl.content, [vals], root, 'r');
      for (const [k, kid] of this.kids) if (!this.seen.has(k)) { kid.unmount(); this.kids.delete(k); }
      return root;
    }
    walk(tplParent, scopes, out, path) {
      const nodes = tplParent.childNodes;
      for (let i = 0; i < nodes.length; i++) {
        const c = nodes[i];
        if (c.nodeType === 3) {
          const t = c.nodeValue;
          out.appendChild(document.createTextNode(t.indexOf('{{') >= 0 ? interp(t, scopes) : t));
          continue;
        }
        if (c.nodeType !== 1) continue;
        const tag = c.localName;
        if (tag === 'sc-if') {
          const m = WHOLE.exec(c.getAttribute('value') || '');
          if (m && lookup(m[1], scopes)) this.walk(c, scopes, out, path + '.' + i);
          continue;
        }
        if (tag === 'sc-for') {
          const m = WHOLE.exec(c.getAttribute('list') || '');
          const list = m ? lookup(m[1], scopes) : null;
          const as = c.getAttribute('as') || 'item';
          if (Array.isArray(list)) list.forEach((item, idx) => { const sc = { $index: idx }; sc[as] = item; this.walk(c, [sc].concat(scopes), out, path + '.' + i + ':' + idx); });
          continue;
        }
        if (tag === 'dc-import') {
          const name = c.getAttribute('name');
          const key = path + '.' + i + '#' + name;
          this.seen.add(key);
          let kid = this.kids.get(key);
          if (!kid) {
            kid = new Host(name, {});
            kid.el = kid.build();
            kid.attach();
            this.kids.set(key, kid);
            setTimeout(() => { if (kid.inst.__host && kid.inst.componentDidMount) kid.inst.componentDidMount(); }, 0);
          }
          const ph = document.createElement('x-comp');
          ph.style.display = 'contents';
          ph.__comp = kid;
          out.appendChild(ph);
          continue;
        }
        const el = c.cloneNode(false);
        for (const at of Array.from(c.attributes)) {
          const name = at.name, val = at.value;
          const isEvent = name.length > 2 && name.slice(0, 2) === 'on';
          const isProp = PROPS[name] === 1;
          const isSrc = name === 'x-src';
          if (!isEvent && !isProp && !isSrc && val.indexOf('{{') < 0) continue;
          const m = WHOLE.exec(val);
          const raw = m ? lookup(m[1], scopes) : (val.indexOf('{{') >= 0 ? interp(val, scopes) : val);
          if (isEvent) { el.removeAttribute(name); el.__h = el.__h || {}; el.__h[evType(el, name)] = raw; continue; }
          if (isProp) {
            el.removeAttribute(name);
            el.__p = el.__p || {};
            el.__p[name] = name === 'value' ? raw : (m ? !!raw : true);
            continue;
          }
          if (isSrc) { el.removeAttribute(name); if (raw) el.setAttribute('src', String(raw)); continue; }
          if (m && !/^(aria-|data-|role$)/.test(name) && (raw === false || raw == null)) { el.removeAttribute(name); continue; }
          el.setAttribute(name, raw === true && !/^aria-/.test(name) ? '' : String(raw));
        }
        if (el.__p) applyProps(el, el.__p);
        bind(el);
        this.walk(c, scopes, el, path + '.' + i);
        out.appendChild(el);
      }
    }
  }

  window.FM = {
    DCLogic,
    define(name, tplId, cls) { registry[name] = { tpl: tplId, cls }; },
    mount(name, container, props) { return new Host(name, props).mount(container); }
  };
  window.DCLogic = DCLogic;
})();
