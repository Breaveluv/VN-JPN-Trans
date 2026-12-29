// JP-VN Translate · Chuyển giao diện Sáng (Studio Paper mặc định) / Tối (Studio Slate)
(function () {
  var THEME_KEY = 'jpvn.theme';
  var ICON_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  var ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';

  function applyTheme(mode) {
    var isDark = mode === 'dark';
    document.body.classList.toggle('theme-dark', isDark);
    document.body.classList.remove('theme-light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#13171F' : '#F4F6F9');
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.innerHTML = isDark ? (ICON_SUN + '<span>Sáng</span>') : (ICON_MOON + '<span>Tối</span>');
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.title = isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối';
    }
  }

  function init() {
    var savedTheme = '';
    try { savedTheme = localStorage.getItem(THEME_KEY) || ''; } catch (_e) {}
    var mode = savedTheme === 'dark' ? 'dark' : 'light';
    applyTheme(mode);

    var host = document.querySelector('.masthead-right') || document.querySelector('.room-top-right');
    if (!host || document.getElementById('themeToggleBtn')) return;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'themeToggleBtn';
    btn.className = 'dock-btn theme-toggle-btn';
    btn.addEventListener('click', function () {
      var next = document.body.classList.contains('theme-dark') ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch (_e) {}
      applyTheme(next);
    });
    host.insertBefore(btn, host.firstChild);
    applyTheme(mode);

    // Đăng ký PWA Service Worker & hiện nút cài app khi trình duyệt hỗ trợ
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    }
    var deferredInstall = null;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstall = e;
      if (document.getElementById('pwaInstallBtn')) return;
      var installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.id = 'pwaInstallBtn';
      installBtn.className = 'dock-btn';
      installBtn.textContent = 'Cài ứng dụng';
      installBtn.title = 'Cài đặt JP-VN Translate ra màn hình chính';
      installBtn.addEventListener('click', function () {
        if (!deferredInstall) return;
        deferredInstall.prompt();
        deferredInstall.userChoice.finally(function () {
          deferredInstall = null;
          installBtn.remove();
        });
      });
      host.insertBefore(installBtn, btn);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
