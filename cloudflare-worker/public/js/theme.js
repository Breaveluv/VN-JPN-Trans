// JP-VN Translate · Chuyển giao diện Sáng (Warm Washi) / Tối (Obsidian Studio)
(function () {
  var STORAGE_KEY = 'jpvn.theme';

  function applyTheme(mode) {
    var isLight = mode === 'light';
    document.body.classList.toggle('theme-light', isLight);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#FAF8F4' : '#0E1116');
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = isLight ? '🌙 Tối' : '☀️ Sáng';
      btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
      btn.title = isLight ? 'Chuyển sang giao diện Tối (Dark Mode)' : 'Chuyển sang giao diện Sáng (Light Mode)';
    }
  }

  function init() {
    var saved = '';
    try { saved = localStorage.getItem(STORAGE_KEY) || ''; } catch (_) {}
    var mode = saved === 'light' ? 'light' : 'dark';
    applyTheme(mode);

    if (document.getElementById('themeToggleBtn')) return;
    var host = document.querySelector('.masthead-right') || document.querySelector('.room-top-right');
    if (!host) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'themeToggleBtn';
    btn.className = 'dock-btn theme-toggle-btn';
    btn.addEventListener('click', function () {
      var next = document.body.classList.contains('theme-light') ? 'dark' : 'light';
      try { localStorage.setItem(STORAGE_KEY, next); } catch (_) {}
      applyTheme(next);
    });
    host.insertBefore(btn, host.firstChild);
    applyTheme(mode);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
