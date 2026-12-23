/**
 * Finding the way back to the open case after the page is reloaded (keeping the UYAP session alive
 * during a long download), and to the next case of a queue.
 *
 * After a reload the portal shows either its home page or the query page, and an information window
 * (announcements, KVKK notice) may cover it at any moment. The way back is therefore not a fixed
 * list of steps: each turn the state of the page is read and the next step is chosen from it, until
 * the case window of the same case is open on its Evrak tab.
 *
 * Choosing a yargı türü or "Kapalı" (dosyaDurumu) loads the court list again and clears the rest of
 * the form; they are therefore set before the court and the numbers. (Seen on 2026-12-13: the page
 * keeps the "dosyaDurumu" radios commented out; they are used only when the form shows them.)
 */
(function initPortalNavigation(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_WINDOW, QUERY } = portal.definitions || require('./definitions.js');
  const { sleep, lineText, isElementVisible } = portal.dom || require('./dom.js');
  const { isPageLoading, createIndicatorWatch } = portal.loading || require('./loading.js');
  const { findOpenCaseModal } = portal.caseWindow || require('./case-window.js');
  const compat = portal.compat || require('./compat.js');
  const { dismissButtonOf, findInfoModal, isSessionEndedPage } = portal.pageState || require('./page-state.js');
  const bridge = portal.bridge || require('./bridge.js');
  const { queryFormShown, isMenuShown, isMenuLinkVisible, menuLinkFor } = portal.query || require('./query.js');
  const { readListRows, listNextPage, listInfoText, reportUnknownList, markListRows, freshEmptyList, freshListShown } = portal.caseList || require('./case-list.js');

  const NAV_STATE = Object.freeze({
    SESSION_ENDED: 'SESSION_ENDED',
    BUSY: 'BUSY',
    INFO_MODAL: 'INFO_MODAL',
    CASE_OPEN: 'CASE_OPEN',
    LIST: 'LIST',
    QUERY_FORM: 'QUERY_FORM',
    MENU: 'MENU',
    UNKNOWN: 'UNKNOWN'
  });

  /**
   * State of the page now, for the target query (which query page leads to the case).
   * Order matters: a covering window first, then the case window, the list, the form, the menu.
   */
  function detectNavState(doc, query, ignoreIndicator = false) {
    if (isSessionEndedPage(doc)) return { state: NAV_STATE.SESSION_ENDED };
    const info = findInfoModal(doc);
    if (info) return { state: NAV_STATE.INFO_MODAL, ...info };
    const caseModal = findOpenCaseModal(doc);
    if (caseModal) {
      const titleEl = caseModal.querySelector(CASE_WINDOW.TITLE) || doc.getElementById(CASE_WINDOW.TITLE_ID);
      return { state: NAV_STATE.CASE_OPEN, modal: caseModal, title: lineText(titleEl) };
    }
    if (isPageLoading(doc, ignoreIndicator)) return { state: NAV_STATE.BUSY };
    const menu = query ? query.menu : 'dosya';
    if (queryFormShown(doc, menu)) {
      const rows = readListRows(doc);
      if (rows && rows.length > 0) return { state: NAV_STATE.LIST, rows };
      return { state: NAV_STATE.QUERY_FORM };
    }
    if (isMenuShown(doc)) return { state: NAV_STATE.MENU };
    return { state: NAV_STATE.UNKNOWN };
  }

  function navError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  /**
   * Leads the page back to the case window of the case with caseHash, opened from the same query,
   * and opens its Evrak tab. Steps are chosen from the state of the page each turn.
   *
   * hooks: { hashTitle(title) → Promise<hash>, onStep(text), onList() }. onList is called once, when
   * the list answering the query sent here is shown (the watch of cases reads it there). Clicks and
   * field changes go through the page's own handlers (bridge.js).
   *
   * untilList: no case is opened; the way ends when the query sent here is answered: { list: true }
   * with its list on screen, or { empty: true } (an open case window is closed on the way).
   * untilForm: no query is sent; the way ends at the query page of the query's menu: { form: true }.
   */
  async function navigateToCase({ doc = document, caseHash, query, signal = null, hooks, timeoutMs = 180000, stepTimeoutMs = 30000, untilList = false, untilForm = false }) {
    const wait = (ms) => sleep(ms, signal);
    const step = (text) => { if (typeof hooks.onStep === 'function') hooks.onStep(text); };
    const deadline = Date.now() + timeoutMs;
    let queried = false;
    let queryAttempts = 0;
    let menuClicks = 0;
    let pagesTried = 0;
    let lastStep = 'sayfanın yüklenmesi';
    let waitingSince = 0;
    let openedAt = 0; // “Dosya Görüntüle” of the case’s own row was pressed
    let wrongOpened = 0;
    let untitledSince = 0;
    let listTold = false;
    const indicatorLeftOver = createIndicatorWatch(doc, { pendingRequests: bridge.pendingRequests });

    const waitFor = async (predicate, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (predicate()) return true;
        await wait(250);
      }
      return predicate();
    };

    // The query may come from a kept record or a backup: nothing but the portal's own query is filled in and pressed
    if (query && !portal.query.isRunnableQuery(query)) throw navError('REFRESH_NAV_FAILED', 'Dava dosyasının açıldığı sorgunun kaydı geçersiz.');

    while (true) {
      if (signal && signal.aborted) throw new DOMException('İşlem durduruldu.', 'AbortError');
      if (Date.now() > deadline) {
        throw navError('REFRESH_NAV_TIMEOUT', `Sayfa yenilendikten sonra dava dosyası açılamadı (kalınan adım: ${lastStep}).`);
      }
      let st = detectNavState(doc, query);
      if (st.state === NAV_STATE.BUSY && (await indicatorLeftOver())) st = detectNavState(doc, query, true);

      if (st.state === NAV_STATE.SESSION_ENDED) {
        throw navError('SESSION_EXPIRED', 'Sayfa yenilendikten sonra UYAP giriş ya da hata sayfası açıldı; oturum sona ermiş olabilir.');
      }

      if (st.state === NAV_STATE.INFO_MODAL) {
        lastStep = 'bilgilendirme penceresinin kapatılması';
        step('Bilgilendirme penceresi kapatılıyor');
        await bridge.nativeClick(st.button);
        await waitFor(() => !isElementVisible(st.modal), 5000);
        waitingSince = 0;
        continue;
      }

      if (st.state === NAV_STATE.CASE_OPEN) {
        if (!st.title) {
          // The window opens before its title is put in.
          if (!untitledSince) untitledSince = Date.now();
          if (Date.now() - untitledSince < 10000) {
            await wait(250);
            continue;
          }
        }
        untitledSince = 0;
        const hash = st.title ? await hooks.hashTitle(st.title) : '';
        if (hash && hash === caseHash) {
          lastStep = '“Evrak” sekmesinin açılması';
          step('“Evrak” sekmesi açılıyor');
          return { title: st.title };
        }
        if (openedAt) {
          if (Date.now() - openedAt < 5000) {
            await wait(250);
            continue;
          }
          openedAt = 0;
          wrongOpened += 1;
          if (wrongOpened >= 2) {
            throw navError('REFRESH_NAV_FAILED', 'Açılan dava dosyası penceresi, listede seçilen davayla eşleşmedi.');
          }
        }
        lastStep = 'başka bir dava dosyası penceresinin kapatılması';
        step('Açık olan başka bir dava dosyası kapatılıyor');
        const btn = dismissButtonOf(st.modal);
        if (!btn) throw navError('REFRESH_NAV_FAILED', 'Açık olan başka bir dava dosyası penceresi kapatılamadı.');
        await bridge.nativeClick(btn);
        await waitFor(() => !isElementVisible(st.modal), 5000);
        continue;
      }

      if ((st.state === NAV_STATE.LIST || st.state === NAV_STATE.QUERY_FORM) && untilForm) return { form: true };

      if (st.state === NAV_STATE.LIST && untilList) {
        if (queried && freshListShown(doc)) return { list: true };
        if (!queried) {
          await runQuery();
          continue;
        }
        // The rows shown are those before the query: its answer has not come yet.
        if (!waitingSince) waitingSince = Date.now();
        if (Date.now() - waitingSince < stepTimeoutMs) {
          await wait(300);
          continue;
        }
        if (queryAttempts >= 3) throw navError('REFRESH_NAV_FAILED', 'Sorgu sonuç vermedi.');
        await runQuery();
        continue;
      }

      if (st.state === NAV_STATE.LIST) {
        // The same here: the list left from before is not looked through for the case, nor told as the answer
        // (a page that keeps its very rows is taken as answered once the time is over)
        if (queried && !freshListShown(doc)) {
          if (!waitingSince) waitingSince = Date.now();
          if (Date.now() - waitingSince < stepTimeoutMs) {
            await wait(300);
            continue;
          }
        }
        if (queried && !listTold && typeof hooks.onList === 'function') {
          listTold = true;
          try {
            await hooks.onList();
          } catch {
            // Reading the list for the hook does not stop the way to the case.
          }
        }
        lastStep = 'dava listesinde dava dosyasının bulunması';
        step('Dava listesinde dosya aranıyor');
        let match = null;
        for (const row of st.rows) {
          if (row.title && row.button && (await hooks.hashTitle(row.title)) === caseHash) {
            match = row;
            break;
          }
        }
        if (match) {
          lastStep = '“Dosya Görüntüle” ile dava dosyasının açılması';
          step('Dava dosyası açılıyor');
          openedAt = Date.now();
          await bridge.nativeClick(match.button);
          await waitFor(() => Boolean(findOpenCaseModal(doc)) || Boolean(findInfoModal(doc)), stepTimeoutMs);
          pagesTried = 0;
          continue;
        }
        const next = listNextPage(doc);
        if (next && pagesTried < 200) {
          const before = listInfoText(doc);
          pagesTried += 1;
          step(`Dava listesinde dosya aranıyor (sayfa ${pagesTried + 1})`);
          await bridge.nativeClick(next);
          await waitFor(() => listInfoText(doc) !== before, stepTimeoutMs);
          continue;
        }
        if (!queried && query) {
          // A list left from before is not the one the case was opened from: query again.
          await runQuery();
          continue;
        }
        reportUnknownList(doc);
        throw navError('REFRESH_CASE_NOT_FOUND', 'Sayfa yenilendikten sonra dava dosyası sorgu sonucunda bulunamadı.');
      }

      if (st.state === NAV_STATE.QUERY_FORM) {
        if (!query) throw navError('REFRESH_NAV_FAILED', 'Dava dosyasının açıldığı sorgu bilinmiyor.');
        if (queried) {
          if (untilList && freshEmptyList(doc)) return { empty: true };
          // The query was answered with an empty list: asked once more, then the case is not listed.
          if (freshEmptyList(doc)) {
            if (queryAttempts >= 2) throw navError('REFRESH_CASE_NOT_FOUND', 'Sayfa yenilendikten sonra yapılan sorgu boş liste döndürdü; dava dosyası sorgu sonucunda bulunamadı.');
            await runQuery();
            continue;
          }
          // The query was sent; its list has not appeared yet.
          if (!waitingSince) waitingSince = Date.now();
          if (Date.now() - waitingSince < stepTimeoutMs) {
            await wait(300);
            continue;
          }
          if (queryAttempts >= 3) {
            throw navError('REFRESH_CASE_NOT_FOUND', 'Sayfa yenilendikten sonra yapılan sorgu sonuç vermedi.');
          }
        }
        await runQuery();
        continue;
      }

      if (st.state === NAV_STATE.MENU) {
        if (!query) throw navError('REFRESH_NAV_FAILED', 'Dava dosyasının açıldığı sorgu bilinmiyor.');
        if (menuClicks >= 6) {
          throw navError('REFRESH_NAV_FAILED', 'Sayfa yenilendikten sonra sorgu sayfasına gidilemedi.');
        }
        const { link, isParent } = menuLinkFor(doc, query.menu);
        if (!link) {
          compat.report('menu', query.menu);
          throw navError('REFRESH_NAV_FAILED', 'Sol menüde dosya sorgulama bağlantısı bulunamadı.');
        }
        lastStep = 'sorgu sayfasının açılması';
        step(query.menu === 'danistay' ? '“Danıştay Dosya Sorgulama” açılıyor' : '“Dosya Sorgulama” açılıyor');
        menuClicks += 1;
        await bridge.nativeClick(link);
        if (isParent) {
          await waitFor(() => isMenuLinkVisible(doc, query.menu), 5000);
        } else {
          await waitFor(() => queryFormShown(doc, query.menu) || Boolean(findInfoModal(doc)), stepTimeoutMs);
        }
        continue;
      }

      // BUSY or not recognised yet: the page is still loading.
      await wait(300);
    }

    /** Puts the query's value into a field that holds another; true when it was changed. */
    async function setQueryField(id) {
      if (!(id in query.fields)) return false;
      const el = doc.getElementById(id);
      if (!el) return false;
      let value = query.fields[id];
      if (el.value === value) return false;
      if (el.tagName === 'SELECT' && value !== '') {
        // Options of a select may be filled after the field before it changed.
        const has = () => Array.from(el.options).some((o) => o.value === value);
        if (!(await waitFor(has, Math.min(stepTimeoutMs, 15000)))) {
          // A court that is not listed any more: every court is queried, which holds the case too.
          if (id !== QUERY.COURT_FIELD_ID || !Array.from(el.options).some((o) => o.value === '')) {
            throw navError('REFRESH_NAV_FAILED', 'Sorgu formunda dava dosyasının seçimi yeniden yapılamadı.');
          }
          query = { ...query, fields: { ...query.fields, [QUERY.COURT_FIELD_ID]: '' } };
          value = '';
          if (el.value === '') return false;
        }
      }
      await bridge.setField(id, value, doc);
      await wait(250);
      return true;
    }

    async function runQuery() {
      lastStep = 'sorgunun yeniden yapılması';
      step('Dava dosyası yeniden sorgulanıyor');
      queryAttempts += 1;
      // The yargı türü and the radios load the court list again and clear the other fields: they are
      // set first. The page may still put its own values in afterwards, so the form is read again
      // before the query is sent.
      const first = QUERY.FIRST_FIELD_IDS;
      const rest = QUERY.FIELD_IDS.filter((id) => !first.includes(id));
      const settled = async () => {
        await wait(300);
        const end = Date.now() + stepTimeoutMs;
        while (Date.now() < end && isPageLoading(doc, await indicatorLeftOver())) await wait(250);
      };
      for (let round = 0; round < 4; round += 1) {
        let changed = false;
        for (const id of first) if (await setQueryField(id)) changed = true;
        for (const [name, value] of Object.entries(query.radios || {})) {
          const radio = Array.from(doc.querySelectorAll(`input[type="radio"][name="${name}"]`)).find((r) => String(r.value) === value);
          if (radio && !radio.checked) {
            await bridge.nativeClick(radio);
            changed = true;
            await settled();
          }
        }
        for (const id of rest) if (await setQueryField(id)) changed = true;
        if (!changed) break;
        await settled();
      }
      const button = doc.getElementById(query.button);
      if (!button) {
        compat.report(query.menu === 'danistay' ? 'danistayQuery' : 'dosyaQuery', 'button');
        throw navError('REFRESH_NAV_FAILED', 'Sorgu düğmesi bulunamadı.');
      }
      queried = true;
      waitingSince = Date.now();
      markListRows(doc);
      await bridge.nativeClick(button);
      await wait(400);
    }
  }

  const exported = {
    NAV_STATE,
    detectNavState,
    navigateToCase
  };

  portal.navigation = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
