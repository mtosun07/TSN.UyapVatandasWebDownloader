(function initUyapOverlayPill(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { RUN_STATUS } = ns;
  const { EXT_IGNORE_ATTR } = ns.portal.dom;

  class InPageOverlayPill {
    constructor(callbacks = {}) {
      this.callbacks = callbacks;
      this.hostEl = null;
      this.shadow = null;
      this.els = null;
      this.minimized = false;
    }

    ensureMounted() {
      if (this.hostEl && document.body && document.body.contains(this.hostEl)) {
        return;
      }
      if (!document.body) return;

      const host = document.createElement('div');
      host.setAttribute(EXT_IGNORE_ATTR, 'true');
      host.style.cssText = 'all: initial; position: fixed; right: 18px; bottom: 18px; z-index: 2147483646; pointer-events: none;';

      // The card follows the chosen design and mode (ui/card-colors.js); the portal page is not touched.
      if (ns.cardColors) {
        if (this.stopColors) this.stopColors();
        this.stopColors = ns.cardColors.follow(host);
      }
      const shadow = host.attachShadow({ mode: ns.portalElements.shadowMode() });
      shadow.innerHTML = `
        <style>
          ${ns.cardColors ? ns.cardColors.CSS : ''}
          :host {
            --figure: Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif;
          }
          * { box-sizing: border-box; }
          .wrap {
            font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
            pointer-events: auto; width: 300px; margin-top: 20px; position: relative; }
          .wrap.minimized { width: 220px; }
          .tab {
            position: absolute; top: -20px; left: 0; height: 21px; max-width: 70%;
            padding: 2px 10px 0; border: 1px solid var(--manila-edge); border-bottom: 0;
            border-radius: 7px 7px 0 0; background: var(--manila); color: var(--manila-ink);
            font-family: var(--figure); font-size: 12px; font-weight: 600; white-space: nowrap;
            overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums;
          }
          .card {
            background: var(--paper); color: var(--ink);
            border: 1px solid var(--line); border-top: 3px solid var(--manila-band);
            border-radius: 0 var(--card-radius) var(--card-radius) var(--card-radius);
            box-shadow: var(--shadow);
            padding: 10px 12px 12px; font-size: 12.5px; line-height: 1.45;
          }
          .header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
          .title { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 13px; }
          .mark { width: 8px; height: 8px; border-radius: 50%; background: var(--stamp); flex: none; }
          .mark.paused { background: var(--warn-ink); border-radius: 1px; transform: rotate(45deg); }
          .mark.done { background: var(--ok); border-radius: 2px; }
          .mark.error { background: var(--error); border-radius: 2px; }
          .pct { font-family: var(--figure); font-variant-numeric: tabular-nums; color: var(--ink-2); }
          .tools { display: flex; gap: 2px; }
          .icon-btn {
            width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center;
            border: 0; border-radius: 6px; background: transparent; color: var(--ink-3); cursor: pointer;
          }
          .icon-btn:hover { background: var(--paper-2); color: var(--ink); }
          .icon-btn:focus-visible, .btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
          .icon-btn svg { width: 14px; height: 14px; stroke: currentColor; stroke-width: 1.8; fill: none; stroke-linecap: round; }
          .body { margin-top: 8px; }
          .wrap.minimized .body { display: none; }
          .meter { height: 6px; border-radius: 3px; background: var(--line); overflow: hidden; }
          .fill { height: 100%; width: 0; background: var(--stamp); transition: width .3s ease-out; }
          .fill.paused { background: repeating-linear-gradient(135deg, var(--warn-ink) 0 5px, var(--warn-line) 5px 9px); }
          .counts { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; color: var(--ink-2); font-size: 12px; }
          .counts b { font-family: var(--figure); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ink); }
          .case { margin: 0 0 6px; color: var(--ink-2); font-size: 11.5px; line-height: 1.35; overflow-wrap: anywhere; }
          .case[hidden] { display: none; }
          .current {
            margin-top: 4px; color: var(--ink-3); font-size: 11.5px;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          }
          .hint {
            display: none; margin-top: 8px; padding: 6px 8px; border: 1px solid var(--warn-line);
            border-left: 3px solid var(--warn-ink); border-radius: 4px; background: var(--warn-bg);
            color: var(--ink); font-size: 11.5px;
          }
          .actions { display: flex; gap: 6px; margin-top: 10px; }
          .btn {
            flex: 1; min-height: 30px; border-radius: var(--control-radius); border: 1px solid var(--line-strong); background: var(--paper);
            color: var(--ink); font: inherit; font-weight: 600; font-size: 12px; cursor: pointer;
          }
          .btn:hover { border-color: var(--ink-3); }
          .btn.primary { background: var(--primary); border-color: var(--primary); color: var(--on-primary); }
          .btn.primary:hover { background: var(--primary-hover); }
          .btn.stop { flex: 0 0 auto; padding: 0 12px; border-color: transparent; color: var(--error); background: transparent; }
          @media (prefers-reduced-motion: reduce) { .fill { transition: none; } }
        </style>
        <div class="wrap" id="card">
          <div class="tab" id="tabText">Kâtip</div>
          <div class="card" role="status" aria-live="polite">
            <div class="header">
              <div class="title">
                <span class="mark" id="dot"></span>
                <span id="statusTitle">Hazırlanıyor</span>
              </div>
              <div class="tools">
                <button class="icon-btn" id="toggleMinBtn" title="Küçült" aria-label="Küçült">
                  <svg viewBox="0 0 16 16"><path d="M3.5 8h9"/></svg>
                </button>
                <button class="icon-btn" id="hideBtn" title="Kâtip panelini gizle (indirme sürer)" aria-label="Kâtip panelini gizle">
                  <svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>
                </button>
              </div>
            </div>
            <div class="body">
              <div class="case" id="caseText" hidden></div>
              <div class="meter"><div class="fill" id="barFill"></div></div>
              <div class="counts">
                <span id="progressText">0 / 0</span>
                <span id="subStatsText"></span>
              </div>
              <div class="current" id="currentItemText"></div>
              <div class="hint" id="hintBox"></div>
              <div class="actions" id="actionsRow">
                <button class="btn" id="pauseResumeBtn" type="button">Duraklat</button>
                <button class="btn stop" id="stopBtn" type="button">Durdur</button>
                <button class="btn primary" id="indexBtn" type="button" style="display:none">Dizini aç</button>
              </div>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(host);
      this.hostEl = host;
      this.shadow = shadow;
      this.els = {
        card: shadow.getElementById('card'),
        tabText: shadow.getElementById('tabText'),
        dot: shadow.getElementById('dot'),
        statusTitle: shadow.getElementById('statusTitle'),
        toggleMinBtn: shadow.getElementById('toggleMinBtn'),
        hideBtn: shadow.getElementById('hideBtn'),
        barFill: shadow.getElementById('barFill'),
        progressText: shadow.getElementById('progressText'),
        subStatsText: shadow.getElementById('subStatsText'),
        currentItemText: shadow.getElementById('currentItemText'),
        caseText: shadow.getElementById('caseText'),
        hintBox: shadow.getElementById('hintBox'),
        actionsRow: shadow.getElementById('actionsRow'),
        pauseResumeBtn: shadow.getElementById('pauseResumeBtn'),
        stopBtn: shadow.getElementById('stopBtn'),
        indexBtn: shadow.getElementById('indexBtn')
      };

      // A finished case: its index opens on the extension's page (the chosen folder), or Chrome's
      // download folder is shown (the extension cannot read it there).
      const onPress = (el, fn) => el.addEventListener('click', (e) => { if (ns.portalElements.byUser(e)) fn(); });
      onPress(this.els.indexBtn, () => {
        this.callbacks.onOpenIndex && this.callbacks.onOpenIndex();
      });

      onPress(this.els.toggleMinBtn, () => {
        this.minimized = !this.minimized;
        this.els.card.classList.toggle('minimized', this.minimized);
        const label = this.minimized ? 'Büyüt' : 'Küçült';
        this.els.toggleMinBtn.title = label;
        this.els.toggleMinBtn.setAttribute('aria-label', label);
      });

      onPress(this.els.hideBtn, () => {
        // Away until another download begins (the state comes several times a second)
        this.hiddenRun = this.runKey;
        this.unmount();
      });

      onPress(this.els.pauseResumeBtn, () => {
        if (this.currentRunStatus === RUN_STATUS.PAUSED) {
          this.callbacks.onResume && this.callbacks.onResume();
        } else if (this.currentRunStatus === RUN_STATUS.RUNNING) {
          this.callbacks.onPause && this.callbacks.onPause();
        }
      });

      onPress(this.els.stopBtn, () => {
        this.callbacks.onStop && this.callbacks.onStop();
      });
    }

    update(state) {
      if (!state || !state.settings || state.settings.showInPageOverlay === false) {
        this.unmount();
        return;
      }

      const activeStatuses = new Set([
        RUN_STATUS.RUNNING,
        RUN_STATUS.PAUSED,
        RUN_STATUS.AWAITING_DECISION,
        RUN_STATUS.STOPPING,
        RUN_STATUS.COMPLETED,
        RUN_STATUS.COMPLETED_WITH_ERRORS
      ]);

      // The card of a finished run goes with the case window.
      const finished = state.runStatus === RUN_STATUS.COMPLETED || state.runStatus === RUN_STATUS.COMPLETED_WITH_ERRORS;
      if (!activeStatuses.has(state.runStatus) || (finished && state.portalStatus === 'NO_CASE_OPEN')) {
        this.unmount();
        return;
      }

      this.runKey = `${(state.caseInfo && state.caseInfo.title) || ''}|${(state.progress && state.progress.startedAt) || 0}`;
      if (this.hiddenRun === this.runKey) {
        this.unmount();
        return;
      }
      this.hiddenRun = '';
      const made = !this.els;
      this.ensureMounted();
      if (!this.els) return;
      if (made && this.minimized) {
        this.els.card.classList.add('minimized');
        this.els.toggleMinBtn.title = 'Büyüt';
        this.els.toggleMinBtn.setAttribute('aria-label', 'Büyüt');
      }

      this.currentRunStatus = state.runStatus;
      const p = state.progress || {};
      const processed = (p.completed || 0) + (p.skipped || 0) + (p.failed || 0);
      const total = Math.max(processed, p.total || 0);
      const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

      const nf = new Intl.NumberFormat('tr-TR');
      // The case by its whole title (court, esas no, type of file): an esas no alone does not tell it
      const caseTitle = state.caseInfo && state.caseInfo.title ? String(state.caseInfo.title) : '';
      this.els.caseText.textContent = caseTitle;
      this.els.caseText.hidden = !caseTitle;
      // In a queue of cases: which one of them this is
      const q = state.queue && state.queue.mine && state.queue.state !== 'stopped' ? state.queue : null;
      this.els.tabText.textContent = q ? `Dava ${nf.format(q.index)}/${nf.format(q.total)}` : 'Kâtip';
      this.els.stopBtn.textContent = q ? 'Kuyruğu durdur' : 'Durdur';
      this.els.barFill.style.width = `${pct}%`;
      this.els.barFill.classList.toggle('paused', state.runStatus === RUN_STATUS.PAUSED);
      this.els.progressText.innerHTML = '';
      const strong = document.createElement('b');
      strong.textContent = `${nf.format(processed)} / ${nf.format(total)}`;
      this.els.progressText.append(strong);
      this.els.subStatsText.textContent = (p.failed || 0) > 0 ? `${nf.format(p.failed)} hata` : `%${pct}`;
      this.els.currentItemText.textContent = state.currentActionText || '';

      this.els.dot.className = 'mark';
      const stopping = state.runStatus === RUN_STATUS.STOPPING;
      this.els.pauseResumeBtn.disabled = stopping;
      this.els.stopBtn.disabled = stopping;
      this.els.pauseResumeBtn.style.display = '';
      this.els.stopBtn.style.display = '';
      this.els.indexBtn.style.display = 'none';
      if (state.runStatus === RUN_STATUS.PAUSED) {
        const session = state.pauseReason === 'SESSION_EXPIRED';
        this.els.dot.classList.add(session ? 'error' : 'paused');
        this.els.statusTitle.textContent = session ? 'Oturum sona erdi' : 'Duraklatıldı';
        this.els.pauseResumeBtn.textContent = session ? 'Giriş yaptım, devam et' : 'Devam et';
        this.els.pauseResumeBtn.className = 'btn primary';
        this.els.actionsRow.style.display = 'flex';
      } else if (state.runStatus === RUN_STATUS.AWAITING_DECISION) {
        this.els.dot.classList.add('paused');
        this.els.statusTitle.textContent = 'Seçim bekleniyor';
        this.els.pauseResumeBtn.textContent = 'Durdur';
        this.els.pauseResumeBtn.className = 'btn';
        this.els.pauseResumeBtn.style.display = 'none';
        this.els.actionsRow.style.display = 'flex';
      } else if (state.runStatus === RUN_STATUS.RUNNING || state.runStatus === RUN_STATUS.STOPPING) {
        this.els.statusTitle.textContent = stopping ? 'Durduruluyor' : 'İndiriliyor';
        this.els.pauseResumeBtn.textContent = 'Duraklat';
        this.els.pauseResumeBtn.className = 'btn';
        this.els.actionsRow.style.display = 'flex';
      } else if (state.runStatus === RUN_STATUS.COMPLETED) {
        this.els.dot.classList.add('done');
        this.els.statusTitle.textContent = 'Tamamlandı';
        this.els.actionsRow.style.display = 'none';
      } else {
        this.els.dot.classList.add('error');
        this.els.statusTitle.textContent = 'Bitti, hatalı evrak var';
        this.els.actionsRow.style.display = 'none';
      }
      const fs = finished ? state.finishSummary : null;
      if (fs && fs.outputs && fs.outputs.index === 'written' && !q) {
        this.els.indexBtn.textContent = fs.target === 'downloads' ? 'Klasörü göster' : 'Dizini aç';
        this.els.indexBtn.style.display = '';
        this.els.pauseResumeBtn.style.display = 'none';
        this.els.stopBtn.style.display = 'none';
        this.els.actionsRow.style.display = 'flex';
      }

      if (state.warningBanner) {
        this.els.hintBox.style.display = 'block';
        this.els.hintBox.textContent = state.warningBanner;
      } else {
        this.els.hintBox.style.display = 'none';
      }
    }

    unmount() {
      if (this.hostEl && this.hostEl.parentElement) {
        this.hostEl.parentElement.removeChild(this.hostEl);
      }
      this.hostEl = null;
      this.shadow = null;
      this.els = null;
    }
  }

  ns.InPageOverlayPill = InPageOverlayPill;

  if (typeof module === 'object' && module.exports) {
    module.exports = { InPageOverlayPill };
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
