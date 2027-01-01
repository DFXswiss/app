// Loads the page again when the main script or the main style of the build does not load.
//
// Right after a deployment the host can hand out the new page a moment before the files that page names are
// reachable: the page answers 200, its main script answers 404, and nothing on the page can repair that, because the
// code that would is in the script that did not arrive. This file is loaded by the app shell (public/index.html)
// ahead of the main script, has the same address in every deployment and depends on no file of the build.
//
// - A failed main file loads the page again after a pause that grows with every attempt (DELAYS).
// - The attempts are counted in localStorage, so the count is still there after the reload, and end at
//   DELAYS.length. Then the page shows a plain message with a reload link and does nothing further by itself.
// - Without a count that can be read and written no attempt is made: nothing would bound them.
// - The count ends when a page has loaded completely, or WINDOW after the last attempt.
// - A lazy chunk is not handled here: the running app repairs it (src/util/client-error.ts).
//
// Plain syntax on purpose: no build step touches this file, so it runs as written. It is a file of its own and no
// inline script, so the page stays within a Content Security Policy that allows scripts of its own origin only
// (public/_headers). src/__tests__/boot-recovery.test.ts runs this file.
(function () {
  var KEY = 'dfx.bootReloads';
  var DELAYS = [1000, 2000, 4000, 8000];
  var WINDOW = 5 * 60 * 1000;
  var MAIN_FILE = /^\/static\/(js\/main\.[0-9a-f]+\.js|css\/main\.[0-9a-f]+\.css)$/;

  // failed: a main file of this page did not load. waiting: a reload is on its way. shown: the message is up.
  var failed = false;
  var waiting = false;
  var shown = false;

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

  // The attempts made so far. Anything that is no count of this file, and a count older than WINDOW, is none.
  function attemptsMade(now) {
    var match = /^(\d+):(\d+)$/.exec(window.localStorage.getItem(KEY) || '');
    if (!match || now - Number(match[2]) >= WINDOW) return 0;
    return Number(match[1]);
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

  function onError(event) {
    var kind = mainFileOf(event.target);
    if (!kind || waiting) return;
    failed = true;

    var now = Date.now();
    var made;
    try {
      made = attemptsMade(now);
      if (made < DELAYS.length) window.localStorage.setItem(KEY, made + 1 + ':' + now);
    } catch (error) {
      made = DELAYS.length;
    }

    if (made >= DELAYS.length) {
      // Only a page without its script is replaced: with the style alone missing the app runs.
      if (kind === 'script') showMessage();
      return;
    }

    waiting = true;
    window.setTimeout(function () {
      window.location.reload();
    }, DELAYS[made]);
  }

  function onLoad() {
    if (failed) return;
    try {
      window.localStorage.removeItem(KEY);
    } catch (error) {
      // Nothing to forget where nothing can be stored.
    }
  }

  // A file that fails to load fires an error event at its element that does not bubble, so it is caught on its
  // way down. The load event of the window comes once every file the page names has loaded or failed.
  window.addEventListener('error', onError, true);
  window.addEventListener('load', onLoad);
})();
