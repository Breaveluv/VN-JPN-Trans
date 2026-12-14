// JP-VN Translate · Chuyển giao diện Sáng / Tối (Màu chủ đạo Hoa Anh Đào · Sakura Rose)
(function () {
  var THEME_KEY = 'jpvn.theme';

  function applyTheme(mode) {
    var isLight = mode !== 'dark';
    document.body.classList.toggle('theme-light', isLight);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#FDF8FA' : '#131016');
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = isLight ? '🌙 Tối' : '☀️ Sáng';
      btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
      btn.title = isLight ? 'Chuyển sang giao diện Tối (Dark Mode)' : 'Chuyển sang giao diện Sáng (Light Mode)';
    }
  }

  function init() {
    var savedTheme = '';
    try { savedTheme = localStorage.getItem(THEME_KEY) || ''; } catch (_) {}
    var mode = savedTheme === 'dark' ? 'dark' : 'light';
    applyTheme(mode);

    var host = document.querySelector('.masthead-right') || document.querySelector('.room-top-right');
    if (!host || document.getElementById('themeToggleBtn')) return;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'themeToggleBtn';
    btn.className = 'dock-btn theme-toggle-btn';
    btn.addEventListener('click', function () {
      var next = document.body.classList.contains('theme-light') ? 'dark' : 'light';
      try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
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
