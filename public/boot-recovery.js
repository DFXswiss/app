// Recovers the page when the main script or the main style of the build does not load.
//
// Right after a deployment the host can hand out the new page a moment before the files that page names are
// reachable: the page answers 200, its main script answers 404, and nothing on the page can repair that, because the
// code that would is in the script that did not arrive. This file is loaded by the app shell (public/index.html)
// ahead of the main script, has the same address in every deployment and depends on no file of the build.
//
// - A failed main script: no app runs on this page, so loading the page again costs the user nothing. The file is
//   asked for again after a pause that grows with every attempt (DELAYS). As soon as it answers, or after the last
//   attempt (the page itself may be an old one whose files are gone), the page is loaded again.
// - A failed main style alone: the app runs, and the user may be entering data or signing. The page is never loaded
//   again for it. The style is requested again in place, after the same pauses, and then left alone.
// - The attempts are counted in memory and end with the page. The one thing that outlives the page is the time of the
//   reload, in the place the app already keeps for the time of its last reload after a file of the build did not load
//   (`dfx.chunkReloadAt`, src/util/client-error.ts; CONTRIBUTING.md names it). Inside WINDOW after that time no
//   further reload is made: the page shows a plain message with a reload link and does nothing further by itself.
// - Without a time that can be read and written no reload is made: nothing would bound them.
// - A lazy chunk is not handled here: the running app repairs it (src/util/client-error.ts).
//
// Plain syntax on purpose: no build step touches this file, so it runs as written. It is a file of its own and no
// inline script, so the page stays within a Content Security Policy that allows scripts of its own origin only
// (public/_headers). src/__tests__/boot-recovery.test.ts runs this file.
(function () {
  var KEY = 'dfx.chunkReloadAt';
  var DELAYS = [1000, 2000, 4000, 8000];
  var WINDOW = 30000;
  var MAIN_FILE = /^\/static\/(js\/main\.[0-9a-f]+\.js|css\/main\.[0-9a-f]+\.css)$/;

  // probing: the main script failed and is asked for again. shown: the message is up.
  // styleAttempts: how often the main style was requested again on this page.
  var probing = false;
  var shown = false;
  var styleAttempts = 0;

  // 'script' or 'style' for a main file of the build on this origin, undefined for everything else.
  function mainFileOf(element) {
    var kind;
    var address;
    if (!element) return undefined;
    if (element.tagName === 'SCRIPT') {
      kind = 'script';
      address = element.src;
    } else if (element.tagName === 'LINK' && element.rel === 'stylesheet') {
      kind = 'style';
      address = element.href;
    } else {
      return undefined;
    }

    var origin = window.location.origin;
    if (address.indexOf(origin + '/') !== 0) return undefined;
    return MAIN_FILE.test(address.slice(origin.length)) ? kind : undefined;
  }

  function showMessage() {
    var root = document.getElementById('root');
    if (shown || !root) return;
    shown = true;

    var link = document.createElement('a');
    link.href = window.location.href;
    link.textContent = 'Reload the page';
    link.style.textDecoration = 'underline';
    link.addEventListener('click', function (event) {
      event.preventDefault();
      window.location.reload();
    });

    var text = document.createElement('div');
    text.className = 'loader';
    text.appendChild(document.createTextNode('The app could not be loaded. '));
    text.appendChild(link);

    var container = document.createElement('div');
    container.className = 'loader-container';
    container.appendChild(text);

    root.textContent = '';
    root.appendChild(container);
  }

  // Loads the page again, once per WINDOW; otherwise, and where the time cannot be kept, shows the message.
  function reloadOrShow() {
    var now = Date.now();
    var allowed = false;
    try {
      var last = Number(window.localStorage.getItem(KEY) || 0);
      if (!(now - last < WINDOW)) {
        window.localStorage.setItem(KEY, String(now));
        allowed = true;
      }
    } catch (error) {
      allowed = false;
    }

    if (allowed) window.location.reload();
    else showMessage();
  }

  // Asks for the main script again after the pause of this attempt; the page is loaded again once it answers, or
  // after the last attempt.
  function probe(address, attempt) {
    window.setTimeout(function () {
      var next = function (found) {
        if (found || attempt + 1 >= DELAYS.length) reloadOrShow();
        else probe(address, attempt + 1);
      };

      if (typeof window.fetch !== 'function') {
        next(false);
        return;
      }

      var onAnswer = function (response) {
        next(Boolean(response && response.ok));
      };
      var onFailure = function () {
        next(false);
      };

      try {
        window.fetch(address, { cache: 'reload', credentials: 'omit' }).then(onAnswer, onFailure);
      } catch (error) {
        next(false);
      }
    }, DELAYS[attempt]);
  }

  // Requests the main style again in place of the element that failed. The page stays as it is.
  function retryStyle(element) {
    if (styleAttempts >= DELAYS.length) return;
    var delay = DELAYS[styleAttempts];
    styleAttempts += 1;

    window.setTimeout(function () {
      var parent = element.parentNode;
      if (!parent) return;

      var fresh = document.createElement('link');
      fresh.rel = 'stylesheet';
      fresh.href = element.href;
      parent.replaceChild(fresh, element);
    }, delay);
  }

  function onError(event) {
    var kind = mainFileOf(event.target);
    if (!kind) return;

    if (kind === 'style') {
      retryStyle(event.target);
      return;
    }

    if (probing) return;
    probing = true;
    probe(event.target.src, 0);
  }

  // A file that fails to load fires an error event at its element that does not bubble, so it is caught on its
  // way down.
  window.addEventListener('error', onError, true);
})();
