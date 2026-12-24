/**
 * İşler: the works in the UYAP tabs, those that ended last and what was told last (ui/work-ui.js draws
 * them; the same as in the panel of the menu).
 */
(function initKatipJobsPage() {
  'use strict';

  const { workUi } = globalThis.UyapDownloader;
  const box = document.getElementById('jobSections');

  function node(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  const bodies = new Map();
  function draw() {
    for (const s of workUi.sections()) {
      if (!bodies.has(s.key)) {
        const panel = node('section', 'panel');
        const head = node('div', 'panel-head');
        const words = node('div');
        const h = node('h2', '', s.title);
        h.id = `isler-${s.key}`;
        panel.setAttribute('aria-labelledby', h.id);
        words.append(h);
        if (s.note) words.append(node('p', 'head-note', s.note));
        head.append(words);
        const body = node('div', 'work-section');
        body.dataset.section = s.key;
        panel.append(head, body);
        box.append(panel);
        bodies.set(s.key, body);
      }
      workUi.fill(bodies.get(s.key), s.nodes.length ? s.nodes : [node('p', 'work-empty', s.empty)]);
    }
  }

  workUi.onDraw(draw);
  draw();
})();
