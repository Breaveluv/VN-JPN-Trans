// JP-VN Translate · Chuyển giao diện Sáng (Warm Washi) / Tối (Obsidian) + 5 Màu chủ đạo
(function () {
  var THEME_KEY = 'jpvn.theme';
  var ACCENT_KEY = 'jpvn.accent';
  var ACCENTS = {
    amber:     { name: 'Hổ phách',     dark: '#E9A23B', dark2: '#F4C56E', light: '#C97A10', light2: '#A66208', darkInk: '#0E1116', rgbD: '233,162,59',  rgbL: '201,122,16' },
    indigo:    { name: 'Chàm Nhật',    dark: '#6366F1', dark2: '#818CF8', light: '#4338CA', light2: '#3730A3', darkInk: '#FFFFFF', rgbD: '99,102,241',  rgbL: '67,56,202' },
    vermilion: { name: 'Đỏ Son Torii', dark: '#EF5A4F', dark2: '#F87171', light: '#C83E33', light2: '#A83228', darkInk: '#FFFFFF', rgbD: '239,90,79',   rgbL: '200,62,51' },
    emerald:   { name: 'Ngọc Lục Bảo', dark: '#22C58B', dark2: '#34D399', light: '#0F8A5F', light2: '#0B6E4B', darkInk: '#071F17', rgbD: '34,197,139',  rgbL: '15,138,95' },
    cobalt:    { name: 'Xanh Dương',   dark: '#3B82F6', dark2: '#60A5FA', light: '#1D4ED8', light2: '#1E40AF', darkInk: '#FFFFFF', rgbD: '59,130,246',  rgbL: '29,78,216' }
  };

  function applyAccent(accentId, isLight) {
    var p = ACCENTS[accentId] || ACCENTS.amber;
    var root = document.body.style;
    root.setProperty('--amber', isLight ? p.light : p.dark);
    root.setProperty('--amber-2', isLight ? p.light2 : p.dark2);
    root.setProperty('--btn-ink', isLight ? '#FFFFFF' : p.darkInk);
    root.setProperty('--accent-rgb', isLight ? p.rgbL : p.rgbD);
    var sel = document.getElementById('accentSelect');
    if (sel && sel.value !== (ACCENTS[accentId] ? accentId : 'amber')) {
      sel.value = ACCENTS[accentId] ? accentId : 'amber';
    }
  }

  function applyTheme(mode, accentId) {
    var isLight = mode === 'light';
    document.body.classList.toggle('theme-light', isLight);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#FAF8F4' : '#0E1116');
    applyAccent(accentId, isLight);
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = isLight ? '🌙 Tối' : '☀️ Sáng';
      btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
      btn.title = isLight ? 'Chuyển sang giao diện Tối (Dark Mode)' : 'Chuyển sang giao diện Sáng (Light Mode)';
    }
  }

  function init() {
    var savedTheme = '';
    var savedAccent = 'amber';
    try {
      savedTheme = localStorage.getItem(THEME_KEY) || '';
      savedAccent = localStorage.getItem(ACCENT_KEY) || 'amber';
    } catch (_) {}
    var mode = savedTheme === 'light' ? 'light' : 'dark';
    applyTheme(mode, savedAccent);

    var host = document.querySelector('.masthead-right') || document.querySelector('.room-top-right');
    if (!host) return;

    if (!document.getElementById('accentSelect')) {
      var sel = document.createElement('select');
      sel.id = 'accentSelect';
      sel.className = 'dock-btn theme-toggle-btn';
      sel.title = 'Chọn màu chủ đạo của giao diện';
      sel.setAttribute('aria-label', 'Chọn màu chủ đạo');
      Object.keys(ACCENTS).forEach(function (k) {
        var opt = document.createElement('option');
        opt.value = k;
        opt.textContent = '🎨 ' + ACCENTS[k].name;
        sel.appendChild(opt);
      });
      sel.value = ACCENTS[savedAccent] ? savedAccent : 'amber';
      sel.addEventListener('change', function () {
        var nextAccent = sel.value || 'amber';
        try { localStorage.setItem(ACCENT_KEY, nextAccent); } catch (_) {}
        applyAccent(nextAccent, document.body.classList.contains('theme-light'));
      });
      host.insertBefore(sel, host.firstChild);
    }

    if (!document.getElementById('themeToggleBtn')) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'themeToggleBtn';
      btn.className = 'dock-btn theme-toggle-btn';
      btn.addEventListener('click', function () {
        var next = document.body.classList.contains('theme-light') ? 'dark' : 'light';
        var curAccent = 'amber';
        try {
          localStorage.setItem(THEME_KEY, next);
          curAccent = localStorage.getItem(ACCENT_KEY) || 'amber';
        } catch (_) {}
        applyTheme(next, curAccent);
      });
      host.insertBefore(btn, host.firstChild);
    }
    applyTheme(mode, savedAccent);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
