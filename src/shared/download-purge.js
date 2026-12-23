(function initUyapDownloadPurge(root) {
  'use strict';

  /*
   * Removing a download that must not be kept (UYAP's error page, a late answer, a document handed
   * over to be written into the chosen folder).
   *
   * The state is read first because Chrome reports calls such as cancel() on a finished download as
   * errors. A small document can finish between that read and cancel(): cancel() then fails and the
   * file would stay on disk under UYAP's own name ("evrak_<no>") in Chrome's download folder. So the
   * state is read again after every step until the download is either stopped or its file removed.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /**
   * downloads: the chrome.downloads API (or a stand-in with search, cancel, removeFile, erase).
   * Returns what happened: 'gone' (no such download), 'cancelled', 'removed', or 'left' (state
   * could not be settled within the attempts; the caller keeps watching the download).
   */
  async function purgeDownload(downloads, downloadId, { attempts = 4 } = {}) {
    let outcome = 'left';
    for (let i = 0; i < attempts; i += 1) {
      let item = null;
      try {
        const found = await downloads.search({ id: downloadId });
        item = found && found[0] ? found[0] : null;
      } catch {
        item = null;
      }
      if (!item) {
        outcome = i === 0 ? 'gone' : outcome;
        break;
      }
      if (item.state === 'in_progress') {
        try {
          await downloads.cancel(downloadId);
          outcome = 'cancelled';
        } catch {
          // Finished in the meantime: read again and remove the file.
        }
        continue;
      }
      if (item.state === 'complete') {
        if (item.exists !== false) {
          try {
            await downloads.removeFile(downloadId);
            outcome = 'removed';
            break;
          } catch {
            // The file may be in use for a moment: read again.
            continue;
          }
        }
        outcome = 'removed';
        break;
      }
      // interrupted (cancelled or failed): nothing is on disk.
      outcome = outcome === 'left' ? 'cancelled' : outcome;
      break;
    }
    if (outcome !== 'left' && outcome !== 'gone') {
      try {
        await downloads.erase({ id: downloadId });
      } catch {
        // ignore
      }
    }
    return outcome;
  }

  const exported = { purgeDownload };
  ns.downloadPurge = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
