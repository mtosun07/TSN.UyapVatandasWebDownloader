// A small HTML reader for the tests of the portal layer (src/portal/): parses a page or a fragment
// and offers the part of the DOM those modules use. No script runs and nothing is loaded, so a page
// is looked at exactly as it was written down.
//
// Visibility follows the few rules of the portal's style sheets that decide what is on screen
// (Bootstrap 3: windows, tabs, menus), then the element's own style attribute.

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'title']);
// An opening tag closes the open element of the same group, as the HTML rules say.
const CLOSES = {
  li: ['li'], option: ['option'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'],
  tbody: ['thead', 'tbody', 'tr', 'td', 'th'], tfoot: ['tbody', 'tr', 'td', 'th'], p: ['p'], dt: ['dt', 'dd'], dd: ['dt', 'dd']
};
const SCOPE_END = { li: ['ul', 'ol'], option: ['select'], tr: ['table'], td: ['tr', 'table'], th: ['tr', 'table'], tbody: ['table'], tfoot: ['table'], p: ['div', 'td', 'li', 'body'], dt: ['dl'], dd: ['dl'] };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (s) => s
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (m, n) => ENTITIES[n]);

// ---------- Selectors ----------

const TOKEN = /\s*([>+~])\s*|(\s+)|(\*|[a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([*^$~|]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]|:not\(([^)]*)\)|:([\w-]+)/y;

function parseSelector(text) {
  return splitList(text).map((part) => {
    const steps = [{ combinator: '', tests: [] }];
    const token = new RegExp(TOKEN); // a position of its own: the selector in ":not(…)" is read meanwhile
    const src = part.trim();
    while (token.lastIndex < src.length) {
      const m = token.exec(src);
      if (!m) throw new Error(`mini-dom: selector not supported: ${text}`);
      const tests = steps[steps.length - 1].tests;
      if (m[1] || m[2]) steps.push({ combinator: m[1] || ' ', tests: [] });
      else if (m[3]) { if (m[3] !== '*') tests.push((el) => el.localName === m[3].toLowerCase()); }
      else if (m[4]) tests.push((el) => el.id === m[4]);
      else if (m[5]) tests.push((el) => el.classList.contains(m[5]));
      else if (m[6]) tests.push(attributeTest(m[6], m[7], m[8] ?? m[9] ?? m[10]));
      else if (m[11] !== undefined) { const inner = parseSelector(m[11]); tests.push((el) => !inner.some((s) => matchSteps(el, s, null))); }
      else if (m[12] === 'scope') tests.push((el, scope) => el === scope);
      else if (m[12] === 'checked') tests.push((el) => el.checked === true);
      else if (m[12] === 'first-child') tests.push((el) => Boolean(el.parentElement) && el.parentElement.children[0] === el);
      else if (m[12] === 'last-child') tests.push((el) => Boolean(el.parentElement) && el.parentElement.children.at(-1) === el);
      else throw new Error(`mini-dom: selector not supported: ${text}`);
    }
    return steps;
  });
}

function splitList(text) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth += 1;
    if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur];
}

function attributeTest(name, op, value) {
  if (!op) return (el) => el.hasAttribute(name);
  return (el) => {
    const v = el.getAttribute(name);
    if (v === null) return false;
    if (op === '=') return v === value;
    if (op === '*=') return value !== '' && v.includes(value);
    if (op === '^=') return value !== '' && v.startsWith(value);
    if (op === '$=') return value !== '' && v.endsWith(value);
    throw new Error(`mini-dom: ${op} not supported`);
  };
}

function matchSteps(el, steps, scope, i = steps.length - 1) {
  if (!steps[i].tests.every((t) => t(el, scope))) return false;
  if (i === 0) return true;
  if (steps[i].combinator === '>') return Boolean(el.parentElement) && matchSteps(el.parentElement, steps, scope, i - 1);
  if (steps[i].combinator !== ' ') throw new Error('mini-dom: combinator not supported');
  for (let p = el.parentElement; p; p = p.parentElement) if (matchSteps(p, steps, scope, i - 1)) return true;
  return false;
}

const parsed = new Map();
function selectorOf(text) {
  if (!parsed.has(text)) parsed.set(text, parseSelector(text));
  return parsed.get(text);
}

// ---------- Nodes ----------

class MiniText {
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
  get textContent() { return this.data; }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((n) => n !== this); this.parentNode = null; }
}

class MiniElement {
  constructor(doc, tag) {
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.style = {};
    this.listeners = {};
    const el = this;
    this.classList = {
      contains: (c) => el._classes().includes(c),
      add: (...cs) => el.setAttribute('class', [...new Set([...el._classes(), ...cs])].join(' ')),
      remove: (...cs) => el.setAttribute('class', el._classes().filter((c) => !cs.includes(c)).join(' '))
    };
  }

  _classes() { return (this.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
  get id() { return this.getAttribute('id') || ''; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { for (let n = this; n; n = n.parentNode) if (n === this.ownerDocument.documentElement) return true; return false; }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(text) { this.childNodes = []; this.append(new MiniText(String(text))); }
  // Enough for telling whether a tree was drawn again
  get innerHTML() { return this.childNodes.map((n) => (n.nodeType === 3 ? n.data : `<${n.localName}${[...n.attributes].map(([k, v]) => ` ${k}="${v}"`).join('')}>${n.innerHTML}`)).join(''); }

  append(...nodes) { for (const node of nodes) { if (node.parentNode) node.remove(); node.parentNode = this; this.childNodes.push(node); } }
  replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); }
  // Inserting (for the additions of src/portal/additions.js): a node is taken from its old place first
  appendChild(node) { if (node.parentNode) node.remove(); this.append(node); return node; }
  insertBefore(node, ref) {
    if (node.parentNode) node.remove();
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    node.parentNode = this;
    if (i < 0) this.childNodes.push(node); else this.childNodes.splice(i, 0, node);
    return node;
  }
  removeChild(node) { node.remove(); return node; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] || null : null; }
  get previousSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) - 1] || null : null; }
  // A shadow root is a separate tree: the page's selectors do not see into it
  attachShadow() {
    // As in Chrome: only these elements and names with a hyphen (custom elements) take one
    if (!/^(article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/.test(this.localName) && !this.localName.includes('-')) throw new Error(`NotSupportedError: <${this.localName}> takes no shadow root`);
    const shadow = new MiniElement(this.ownerDocument, '#shadow-root');
    shadow.host = this;
    this.shadowRoot = shadow;
    return shadow;
  }
  set innerHTML(html) { this.childNodes = []; this.append(new MiniText(String(html))); }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((n) => n !== this); this.parentNode = null; }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'style') {
      for (const rule of String(value).split(';')) {
        const i = rule.indexOf(':');
        if (i > 0) this.style[rule.slice(0, i).trim().toLowerCase()] = rule.slice(i + 1).replace(/!important/, '').trim();
      }
    }
  }

  contains(other) { for (let n = other; n; n = n.parentNode) if (n === this) return true; return false; }
  matches(sel) { return selectorOf(sel).some((s) => matchSteps(this, s, null)); }
  closest(sel) { for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n; return null; }
  * _descendants() { for (const c of this.childNodes) if (c.nodeType === 1) { yield c; yield* c._descendants(); } }
  querySelectorAll(sel) {
    const s = selectorOf(sel);
    return [...this._descendants()].filter((el) => s.some((steps) => matchSteps(el, steps, this)));
  }
  querySelector(sel) {
    const s = selectorOf(sel);
    for (const el of this._descendants()) if (s.some((steps) => matchSteps(el, steps, this))) return el;
    return null;
  }

  // data-… attributes by their names in a script (data-sort → dataset.sort)
  get dataset() {
    const nameOf = (k) => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {
      get: (_, k) => (typeof k === 'string' ? this.getAttribute(nameOf(k)) ?? undefined : undefined),
      set: (_, k, v) => { this.setAttribute(nameOf(k), v); return true; },
      deleteProperty: (_, k) => { this.removeAttribute(nameOf(k)); return true; }
    });
  }
  get options() { return this.querySelectorAll('option'); }
  get checked() { return this._checked ?? this.hasAttribute('checked'); }
  set checked(v) { this._checked = v; }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.localName === 'select') {
      const all = this.options;
      const o = all.find((x) => x.hasAttribute('selected')) || all[0];
      return o ? o.value : '';
    }
    if (this.localName === 'option') return this.getAttribute('value') ?? this.textContent.trim();
    return this.localName === 'textarea' ? this.textContent : this.getAttribute('value') ?? (this.localName === 'input' ? '' : undefined);
  }
  set value(v) { this._value = String(v); }

  getBoundingClientRect() {
    const on = isShown(this);
    return on ? { left: 10, top: 10, width: 100, height: 20 } : { left: 0, top: 0, width: 0, height: 0 };
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatchEvent(event) {
    const e = typeof event === 'string' ? { type: event } : event;
    // As in a browser: an event made by a script is not trusted; click() below stands for the user's press
    let stopped = false;
    let prevented = false;
    const ev = { type: e.type, target: this, isTrusted: e.isTrusted === true, preventDefault() { prevented = true; }, stopPropagation() {}, stopImmediatePropagation() { stopped = true; } };
    for (let n = this; n && !stopped; n = n.parentNode) for (const fn of (n.listeners && n.listeners[e.type]) || []) if (!stopped) fn(ev);
    return !prevented;
  }
  click() { this.dispatchEvent({ type: 'click', isTrusted: true }); }
  scrollIntoView() {}
}

/** What the portal's style sheets and the element's own style say about its display. */
function displayOf(el) {
  const own = el.style.display;
  if (['head', 'script', 'style', 'template', 'noscript'].includes(el.localName)) return 'none';
  const has = (c) => el.classList.contains(c);
  if (has('hidden') || has('hide') || (el.localName === 'input' && el.getAttribute('type') === 'hidden')) return 'none';
  if (own) return own;
  if (has('modal')) return 'none';
  if (has('tab-pane') && !has('active')) return 'none';
  if (has('dropdown-menu') || has('sub-menu')) return 'none';
  return 'block';
}

function isShown(el) {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (displayOf(n) === 'none') return false;
  return true;
}

class MiniDocument {
  constructor() {
    this.nodeType = 9;
    this.hidden = false;
    this.readyState = 'complete';
    this.listeners = {};
    this.parentNode = null;
    this.documentElement = null;
    this.location = { href: 'https://example.invalid/main/index.jsp', pathname: '/main/index.jsp', origin: 'https://example.invalid' };
    this.defaultView = {
      getComputedStyle: (el) => ({
        display: displayOf(el),
        visibility: el.style.visibility || 'visible',
        opacity: el.style.opacity || (el.classList.contains('fade') && !el.classList.contains('in') ? '0' : '1'),
        position: el.style.position || 'static'
      })
    };
  }
  get body() { return this.querySelector('body'); }
  createElement(tag) { return new MiniElement(this, String(tag).toLowerCase()); }
  createTextNode(text) { return new MiniText(String(text)); }
  get title() { const t = this.querySelector('title'); return t ? t.textContent.trim() : ''; }
  getElementById(id) {
    if (!this._ids) {
      this._ids = new Map();
      for (const el of this._all()) if (el.id && !this._ids.has(el.id)) this._ids.set(el.id, el);
    }
    const el = this._ids.get(id);
    if (el && el.isConnected && el.id === id) return el;
    this._ids = null;
    return this._all().find((x) => x.id === id) || null;
  }
  _all() { return this.documentElement ? [this.documentElement, ...this.documentElement._descendants()] : []; }
  querySelector(sel) { const r = this.documentElement; return r ? (r.matches(sel) ? r : r.querySelector(sel)) : null; }
  querySelectorAll(sel) { const r = this.documentElement; return r ? [...(r.matches(sel) ? [r] : []), ...r.querySelectorAll(sel)] : []; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
}

// ---------- Reading HTML ----------

/** @returns {MiniDocument} the page; a fragment is put into an empty page */
export function parseHtml(html) {
  const doc = new MiniDocument();
  const src = /<body[\s>]/i.test(html) ? html : `<html><head></head><body>${html}</body></html>`;
  const top = new MiniElement(doc, 'html');
  doc.documentElement = top;
  top.parentNode = doc;
  let cur = top;
  let pos = 0;
  const addText = (text) => { if (text) cur.append(new MiniText(decode(text))); };
  const closeTo = (names, ends) => {
    for (let n = cur; n && n !== top; n = n.parentElement) {
      if (names.includes(n.localName)) { cur = n.parentElement; return true; }
      if (ends.includes(n.localName)) return false;
    }
    return false;
  };
  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    if (lt < 0) { addText(src.slice(pos)); break; }
    addText(src.slice(pos, lt));
    if (src.startsWith('<!--', lt)) { const end = src.indexOf('-->', lt); pos = end < 0 ? src.length : end + 3; continue; }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') { pos = src.indexOf('>', lt) + 1 || src.length; continue; }
    const close = /^<\/([a-zA-Z][\w:-]*)[^>]*>/.exec(src.slice(lt, lt + 200));
    if (close) {
      const name = close[1].toLowerCase();
      for (let n = cur; n && n !== top; n = n.parentElement) if (n.localName === name) { cur = n.parentElement; break; }
      pos = lt + close[0].length;
      continue;
    }
    const open = /<([a-zA-Z][\w:-]*)/y;
    open.lastIndex = lt;
    const m = open.exec(src);
    if (!m) { addText('<'); pos = lt + 1; continue; }
    const name = m[1].toLowerCase();
    pos = open.lastIndex;
    const attrs = [];
    const attr = /[\s/]*([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;
    for (;;) {
      const gap = /[\s/]*/y;
      gap.lastIndex = pos;
      gap.exec(src);
      if (src[gap.lastIndex] === '>' || gap.lastIndex >= src.length) { pos = gap.lastIndex + 1; break; }
      attr.lastIndex = pos;
      const a = attr.exec(src);
      if (!a) { pos = src.indexOf('>', pos) + 1 || src.length; break; }
      attrs.push([a[1].toLowerCase(), decode(a[2] ?? a[3] ?? a[4] ?? '')]);
      pos = attr.lastIndex;
    }
    if (name === 'html') { attrs.forEach(([k, v]) => top.setAttribute(k, v)); continue; }
    if (CLOSES[name]) while (closeTo(CLOSES[name], SCOPE_END[name] || [])) { /* the open one ends here */ }
    const el = new MiniElement(doc, name);
    for (const [k, v] of attrs) if (!el.hasAttribute(k)) el.setAttribute(k, v);
    cur.append(el);
    if (RAW_TAGS.has(name)) {
      const ending = new RegExp(`</${name}`, 'gi');
      ending.lastIndex = pos;
      const at = ending.exec(src);
      const end = at ? at.index : -1;
      const text = src.slice(pos, end < 0 ? src.length : end);
      if (text) el.append(new MiniText(name === 'title' || name === 'textarea' ? decode(text) : text));
      pos = end < 0 ? src.length : src.indexOf('>', end) + 1;
    } else if (!VOID_TAGS.has(name)) {
      cur = el;
    }
  }
  return doc;
}
