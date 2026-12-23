/**
 * Looking for a new version: GitHub's public list of the project's releases is read. Pure
 * functions; the service worker is the only one that asks GitHub, and never before the agreement of
 * the installed version was accepted. Nothing of the user goes with the request: no case, no setting,
 * no identifier; GitHub sees, as with any web request, the address and the browser asking.
 *
 * Only full releases count: drafts and pre-releases are passed over. Kâtip never installs anything:
 * a new version is told, with the links of its release page, its licence and its agreement.
 *
 * Preference (PREF_KEY): 'weekly' (the default), 'monthly' or 'off'. State (STATE_KEY):
 *   { checkedAt, latest: { version, url, name, publishedAt } | null, error, notified }
 *   notified: the version already told by a desktop notification (once per version).
 */
(function initUpdateCheck(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const REPO = 'mtosun07/TSN.UyapVatandasWebDownloader';
  const REPO_URL = `https://github.com/${REPO}`;
  const RELEASES_URL = `${REPO_URL}/releases`;
  const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
  const PREF_KEY = 'katip_guncelleme_tercihi';
  const STATE_KEY = 'katip_guncelleme_durumu';
  const PREFS = Object.freeze({ weekly: 7, monthly: 30, off: 0 });
  const DEFAULT_PREF = 'weekly';
  const DAY_MS = 24 * 60 * 60 * 1000;

  const PREF_LABELS = Object.freeze({
    weekly: 'Açık (haftada bir)',
    monthly: 'Açık (ayda bir)',
    off: 'Kapalı'
  });

  const cleanPref = (value) => (Object.prototype.hasOwnProperty.call(PREFS, value) ? value : DEFAULT_PREF);

  /** "v2.0.0" / "2.0.0" / "2.0" → [2, 0, 0]; null for anything else. */
  function parseVersion(value) {
    const m = String(value || '').trim().match(/^v?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?$/i);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
  }

  /** <0, 0, >0 as a is older, the same, newer than b (unreadable versions are the oldest). */
  function compareVersions(a, b) {
    const x = parseVersion(a);
    const y = parseVersion(b);
    if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  }

  const versionText = (value) => {
    const v = parseVersion(value);
    return v ? v.join('.') : '';
  };

  /** Whether an address is of the project's own release pages (the only ones linked). */
  const isReleaseUrl = (url) => {
    try {
      // As the browser would open it: “..” in it leads elsewhere
      return typeof url === 'string' && new URL(url).href === url && url.startsWith(`${RELEASES_URL}/`);
    } catch {
      return false;
    }
  };

  /** A kept release as it may be shown: a readable version and a page of the project, else null. */
  function cleanLatest(latest) {
    const version = versionText(latest && latest.version);
    if (!version) return null;
    return {
      version,
      url: isReleaseUrl(latest.url) ? latest.url : `${RELEASES_URL}/tag/v${version}`,
      name: String(latest.name || '').slice(0, 200),
      publishedAt: Number(latest.publishedAt) || 0
    };
  }

  /** The newest full release of GitHub's answer: { version, url, name, publishedAt } or null. */
  function latestRelease(list) {
    let best = null;
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || r.draft || r.prerelease) continue;
      const version = versionText(r.tag_name);
      if (!version) continue;
      if (best && compareVersions(version, best.version) <= 0) continue;
      best = cleanLatest({ version, url: r.html_url, name: r.name, publishedAt: Date.parse(r.published_at) || 0 });
    }
    return best;
  }

  /** Whether the automatic look is due: never when off; again after 7 (30) days, or after a failure a day later. */
  function isDue(pref, state, now = Date.now()) {
    const days = PREFS[cleanPref(pref)];
    if (!days) return false;
    const at = Number(state && state.checkedAt) || 0;
    if (!at || at > now) return true;
    const wait = state && state.error ? Math.min(days, 1) : days;
    return now - at >= wait * DAY_MS;
  }

  /** A newer full release than the installed version, or null. */
  function newerThan(state, installed) {
    const latest = cleanLatest(state && state.latest);
    return latest && compareVersions(latest.version, installed) > 0 ? latest : null;
  }

  /** The licence and the agreement of a version, as published with its tag. */
  const fileAt = (version, file) => `${REPO_URL}/blob/v${versionText(version) || version}/${file}`;

  const exported = {
    REPO_URL,
    RELEASES_URL,
    RELEASES_API,
    PREF_KEY,
    STATE_KEY,
    PREFS,
    PREF_LABELS,
    DEFAULT_PREF,
    cleanPref,
    parseVersion,
    compareVersions,
    latestRelease,
    cleanLatest,
    isDue,
    newerThan,
    fileAt
  };

  ns.updateCheck = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
