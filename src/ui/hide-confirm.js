/**
 * The consent asked on the extension's pages before cases are hidden on the portal or shown again:
 * the warning, the cases, and the portal's own question (that of the first case), read in the
 * UYAP tab and shown here. One answer for all the cases: with it the UYAP tab answers the portal's
 * questions; nothing is done before the button is pressed, and the button waits for the question.
 */
(function initHideConfirm(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const STYLE = `
    dialog.katip-hide { max-width: 640px; width: calc(100% - 32px); border: 1px solid var(--line-strong); border-radius: var(--r-control);
      background: var(--paper); color: var(--ink); padding: var(--s5); font: inherit; }
    dialog.katip-hide::backdrop { background: rgba(15, 23, 42, 0.35); }
    dialog.katip-hide h2 { margin: 0 0 var(--s3); font-size: 17px; }
    dialog.katip-hide p { margin: 0 0 var(--s3); }
    dialog.katip-hide .warn { padding: var(--s3); border: 1px solid var(--warn-line); background: var(--warn-bg); color: var(--warn-ink); border-radius: var(--r-control); }
    dialog.katip-hide ul { list-style: none; margin: 0 0 var(--s3); padding: 0; max-height: 280px; overflow: auto; }
    dialog.katip-hide li { padding: var(--s2) 0; border-top: 1px solid var(--line); }
    dialog.katip-hide li strong { display: block; }
    dialog.katip-hide label { display: flex; gap: var(--s2); align-items: flex-start; margin-top: var(--s1); }
    dialog.katip-hide blockquote { margin: 0 0 var(--s3); padding: var(--s3); border-left: 3px solid var(--line-strong); background: var(--paper-2, transparent); white-space: pre-wrap; }
    dialog.katip-hide .q-label { margin-bottom: var(--s1); font-weight: 600; }
    dialog.katip-hide .end { font-weight: 600; }
    dialog.katip-hide .multi { padding: var(--s3); border: 1px solid var(--warn-line); background: var(--warn-bg); color: var(--warn-ink); border-radius: var(--r-control); }
    dialog.katip-hide .actions { display: flex; gap: var(--s2); justify-content: flex-end; flex-wrap: wrap; }
  `;

  function ensureStyle(doc) {
    if (doc.getElementById('katip-hide-style')) return;
    const style = doc.createElement('style');
    style.id = 'katip-hide-style';
    style.textContent = STYLE;
    doc.head.append(style);
  }

  /**
   * kind: 'hide' | 'unhide'; labels: the names of the cases; question(): resolves with { text, ms } (the
   * portal's question, how long the answer is awaited) or { error } (no question will come). ended(isOver), when given, is followed
   * once the question is shown: it resolves with { text } when the work no longer waits for the answer
   * here (the time ran out, the work ended), and the window then tells why and keeps only “Kapat”.
   * Resolves true when the user agreed, false when they did not (or closed the window, or no question came).
   */
  function askHideConsent(kind, labels, question, ended = null, doc = document) {
    const T = ns.HIDING_TEXT;
    ensureStyle(doc);
    const hide = kind === 'hide';
    const many = labels.length > 1;
    const el = (tag, cls, text) => {
      const e = doc.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    const dlg = el('dialog', 'katip-hide');
    dlg.setAttribute('aria-labelledby', 'katipHideTitle');
    const h = el('h2', '', hide ? (many ? 'Dava dosyaları gizlensin mi?' : 'Dava dosyası gizlensin mi?') : (many ? 'Dava dosyalarının gizliliği kaldırılsın mı?' : 'Dava dosyasının gizliliği kaldırılsın mı?'));
    h.id = 'katipHideTitle';
    const warn = el('p', 'warn', hide ? T.HIDE_WARNING : T.UNHIDE_WARNING);
    const list = el('ul');
    for (const label of labels) {
      const li = el('li');
      li.append(el('strong', '', label));
      list.append(li);
    }
    const step = el('p', '', ns.hidingText(hide ? 'HIDE_STEP' : 'UNHIDE_STEP'));
    const qBox = el('div', 'question');
    qBox.setAttribute('role', 'status');
    qBox.append(el('p', 'muted', T.QUESTION_WAIT));
    const actions = el('div', 'actions');
    const no = el('button', 'btn btn-quiet', 'Vazgeç');
    no.type = 'button';
    const yes = el('button', 'btn btn-secondary btn-danger-text', `${hide ? 'Onayla ve gizle' : 'Onayla ve gizliliği kaldır'}${many ? ` (${labels.length})` : ''}`);
    yes.type = 'button';
    yes.disabled = true;
    actions.append(no, yes);
    const endBox = el('p', 'warn end');
    endBox.setAttribute('role', 'alert');
    endBox.hidden = true;
    dlg.append(h, warn, list, step, qBox, endBox, actions);
    doc.body.append(dlg);
    return new Promise((resolve) => {
      let over = false;
      const done = (agreed) => {
        if (over) return;
        over = true;
        dlg.close();
        dlg.remove();
        resolve(agreed);
      };
      no.addEventListener('click', () => done(false));
      dlg.addEventListener('cancel', (e) => {
        e.preventDefault();
        done(false);
      });
      yes.addEventListener('click', () => done(true));
      dlg.showModal();
      Promise.resolve()
        .then(() => question())
        .catch((err) => ({ error: (err && err.message) || String(err) }))
        .then((got) => {
          if (over) return;
          if (got && got.text) {
            if (got.ms) step.textContent = ns.hidingText(hide ? 'HIDE_STEP' : 'UNHIDE_STEP', got.ms);
            qBox.replaceChildren(el('p', 'q-label', many ? T.QUESTION_FIRST : T.QUESTION_ONE), el('blockquote', '', `“${got.text}”`));
            if (many) qBox.append(el('p', 'multi', hide ? T.HIDE_MULTI_NOTE : T.UNHIDE_MULTI_NOTE));
            yes.disabled = false;
            if (typeof ended === 'function') {
              Promise.resolve()
                .then(() => ended(() => over))
                .catch(() => null)
                .then((end) => {
                  if (over || !end || !end.text) return;
                  endBox.textContent = end.text;
                  endBox.hidden = false;
                  yes.disabled = true;
                  yes.hidden = true;
                  no.textContent = 'Kapat';
                });
            }
          } else {
            qBox.replaceChildren(el('p', 'warn', (got && got.error) || T.QUESTION_NONE));
            no.textContent = 'Kapat';
          }
        });
    });
  }

  /**
   * The cases to hide that wait in the queue or are being downloaded ([{ label, now, queue, part }]): once hidden,
   * they may not be found on the portal any more. Resolves 'after' (hidden when their download is over),
   * 'drop' (they are not downloaded) or '' (nothing is done).
   */
  function askInDownload(cases, doc = document) {
    ensureStyle(doc);
    const el = (tag, cls, text) => {
      const e = doc.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    const how = (c) => (c.now ? 'şu anda indiriliyor' : c.queue ? 'dava kuyruğunda bekliyor' : c.part ? 'indirilmeye başlandı, indirme tamamlanmadı' : 'indirilmeyi bekliyor');
    const many = cases.length > 1;
    const dlg = el('dialog', 'katip-hide in-download');
    dlg.setAttribute('aria-labelledby', 'katipHideClash');
    const h = el('h2', '', many ? `Gizlenecek ${cases.length} davanın indirilmesi bitmedi` : 'Gizlenecek davanın indirilmesi bitmedi');
    h.id = 'katipHideClash';
    dlg.append(h);
    if (many) {
      const list = el('ul');
      for (const c of cases) {
        const li = el('li');
        li.append(el('strong', '', c.label), el('span', 'muted', `${how(c)[0].toLocaleUpperCase('tr-TR')}${how(c).slice(1)}.`));
        list.append(li);
      }
      dlg.append(list, el('p', '', 'Gizlenen dava portal sorgularında listelenmeyebileceği için sonradan indirilemeyebilir.'));
    } else dlg.append(el('p', '', `${cases[0].label} ${how(cases[0])}. Gizlenen dava portal sorgularında listelenmeyebileceği için sonradan indirilemeyebilir.`));
    const actions = el('div', 'actions');
    // One downloaded by itself is in no queue
    const inQueue = cases.some((c) => c.queue);
    const buttons = [['', 'Vazgeç', 'btn btn-quiet'], ['drop', inQueue ? 'Kuyruktan çıkar ve gizle' : 'İndirmeden vazgeç ve gizle', 'btn btn-secondary'], ['after', 'Önce indir, sonra gizle', 'btn btn-primary']];
    return new Promise((resolve) => {
      const done = (choice) => {
        dlg.close();
        dlg.remove();
        resolve(choice);
      };
      for (const [choice, label, cls] of buttons) {
        const b = el('button', cls, label);
        b.type = 'button';
        b.dataset.answer = choice || 'no';
        b.addEventListener('click', () => done(choice));
        actions.append(b);
      }
      dlg.addEventListener('cancel', (e) => {
        e.preventDefault();
        done('');
      });
      dlg.append(actions);
      doc.body.append(dlg);
      dlg.showModal();
      actions.firstChild.focus();
    });
  }

  /**
   * The work in the UYAP tab (MSG.HIDE_JOB_START) and the user's answer here: the window waits for the
   * portal's first question, and the answer goes to the background (MSG.HIDE_JOB_CONSENT). True when
   * the user agreed; 'queued' when the work waits for another one to end. Throws when the work could not start or the answer could not be passed on.
   */
  async function startHideWork(kind, items, labels) {
    const MSG = ns.MSG;
    const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);
    let started = await send({ type: MSG.HIDE_JOB_START, kind, items });
    // Cases that wait in the queue or are being downloaded: nothing is begun before the user has chosen
    if (started && started.ok && started.clash) {
      const choice = await askInDownload(started.clash.map((c) => ({ ...c, label: labels[items.findIndex((x) => x.h === c.h)] || '' })));
      if (!choice) return false;
      started = await send({ type: MSG.HIDE_JOB_START, kind, items, clash: choice, askedAbout: started.clash.map((c) => c.h), askedAt: started.askedAt });
    }
    if (!started || !started.ok) throw new Error((started && started.error) || 'İşlem başlatılamadı.');
    // Another work goes on: it waits in the line. The portal's question is told on every page of Kâtip when
    // it comes (ui/work-ui.js), with the same warnings and the same answers as this window has.
    if (started.queued) {
      ns.notify.show({ tone: 'info', key: 'sira', text: `${started.queued.text} Portalın sorusu gelince Kâtip sayfalarında bildirilir; orada onaylanmadan hiçbir dava dosyasında işlem yapılmaz.` });
      return 'queued';
    }
    // Another work may begin on another page while this window is open: it is not this one's
    const mine = (job) => (job && started.jobAt && job.at !== started.jobAt ? null : job);
    const question = async () => {
      const end = Date.now() + QUESTION_WAIT_MS;
      while (Date.now() < end) {
        const r = await send({ type: MSG.HIDE_JOB_GET });
        const job = r && r.ok ? mine(r.job) : null;
        if (job && job.question) return { text: job.question, ms: job.consentMs };
        if (!job || job.state !== 'running') {
          const told = job ? [job.error, ...(job.results || []).map((x) => x.text)].filter(Boolean).join(' ') : '';
          return { error: `${ns.HIDING_TEXT.QUESTION_NONE}${told ? ` ${told}` : ''}` };
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return { error: ns.HIDING_TEXT.QUESTION_NONE };
    };
    // Once the question is shown, the work is followed: it may stop waiting for the answer here.
    const ended = async (isOver) => {
      const T = ns.HIDING_TEXT;
      while (!isOver()) {
        await new Promise((resolve) => setTimeout(resolve, ENDED_POLL_MS));
        if (isOver()) return null;
        const r = await send({ type: MSG.HIDE_JOB_GET });
        if (!r || !r.ok) continue;
        const job = mine(r.job);
        if (!job) return { text: T.CONSENT_ENDED };
        if (job.cancel) return { text: T.CONSENT_CANCELLED };
        if (job.expired) return { text: ns.hidingText('CONSENT_EXPIRED', job.consentMs) };
        if (job.consent !== 'pending') return { text: T.CONSENT_ELSEWHERE };
        if (job.state !== 'running') return { text: [T.CONSENT_ENDED, job.error].filter(Boolean).join(' ') };
      }
      return null;
    };
    const agreed = await askHideConsent(kind, labels, question, ended);
    const answer = await send({ type: MSG.HIDE_JOB_CONSENT, yes: agreed, jobAt: started.jobAt });
    if (agreed && answer && answer.expired) throw new Error(ns.hidingText('CONSENT_EXPIRED', answer.consentMs));
    if (agreed && (!answer || !answer.ok || answer.consent !== 'yes')) {
      throw new Error((answer && answer.error) || 'Onay UYAP sekmesine iletilemedi; hiçbir dava dosyasında işlem yapılmadı.');
    }
    return agreed;
  }

  // How long the window waits for the portal's first question (the case may be looked for in several lists)
  const QUESTION_WAIT_MS = 3 * 60 * 1000;
  // How often the open window looks whether the work still waits for its answer
  const ENDED_POLL_MS = 1000;

  ns.askHideConsent = askHideConsent;
  ns.askInDownload = askInDownload;
  ns.startHideWork = startHideWork;
})(typeof globalThis !== 'undefined' ? globalThis : self);
