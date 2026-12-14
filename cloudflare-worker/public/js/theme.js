// JP-VN Translate · Chuyển giao diện Sáng / Tối + Mặc định Hoa Anh Đào (Sakura Rose)
(function () {
  var THEME_KEY = 'jpvn.theme';
  var ACCENT_KEY = 'jpvn.accent';
  var DEFAULT_ACCENT = 'sakura';
  var ACCENTS = {
    sakura:    { name: 'Hoa Anh Đào',  dark: '#F472B6', dark2: '#F9A8D4', light: '#BE185D', light2: '#9D174D', darkInk: '#1F0814', rgbD: '244,114,182', rgbL: '190,24,93' },
    react:     { name: 'React Cyan',   dark: '#58C4DC', dark2: '#7DD3FC', light: '#087EA4', light2: '#0369A1', darkInk: '#0F172A', rgbD: '88,196,220',  rgbL: '8,126,164' },
    indigo:    { name: 'Chàm Nhật',    dark: '#6366F1', dark2: '#818CF8', light: '#4338CA', light2: '#3730A3', darkInk: '#FFFFFF', rgbD: '99,102,241',  rgbL: '67,56,202' },
    vermilion: { name: 'Đỏ Son Torii', dark: '#EF5A4F', dark2: '#F87171', light: '#C83E33', light2: '#A83228', darkInk: '#FFFFFF', rgbD: '239,90,79',   rgbL: '200,62,51' },
    emerald:   { name: 'Ngọc Lục Bảo', dark: '#22C58B', dark2: '#34D399', light: '#0F8A5F', light2: '#0B6E4B', darkInk: '#062016', rgbD: '34,197,139',  rgbL: '15,138,95' },
    amber:     { name: 'Hổ phách',     dark: '#E9A23B', dark2: '#F4C56E', light: '#C97A10', light2: '#A66208', darkInk: '#0E1116', rgbD: '233,162,59',  rgbL: '201,122,16' }
  };

  function applyAccent(accentId, isLight) {
    var key = ACCENTS[accentId] ? accentId : DEFAULT_ACCENT;
    var p = ACCENTS[key];
    var root = document.body.style;
    root.setProperty('--amber', isLight ? p.light : p.dark);
    root.setProperty('--amber-2', isLight ? p.light2 : p.dark2);
    root.setProperty('--btn-ink', isLight ? '#FFFFFF' : p.darkInk);
    root.setProperty('--accent-rgb', isLight ? p.rgbL : p.rgbD);
    var sel = document.getElementById('accentSelect');
    if (sel && sel.value !== key) sel.value = key;
  }

  function applyTheme(mode, accentId) {
    var isLight = mode === 'light';
    document.body.classList.toggle('theme-light', isLight);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#FDF8FA' : '#131016');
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
    var savedAccent = DEFAULT_ACCENT;
    try {
      savedTheme = localStorage.getItem(THEME_KEY) || '';
      savedAccent = localStorage.getItem(ACCENT_KEY) || DEFAULT_ACCENT;
    } catch (_) {}
    var mode = savedTheme === 'dark' ? 'dark' : 'light';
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
        opt.textContent = '🌸 ' + ACCENTS[k].name;
        sel.appendChild(opt);
      });
      sel.value = ACCENTS[savedAccent] ? savedAccent : DEFAULT_ACCENT;
      sel.addEventListener('change', function () {
        var nextAccent = sel.value || DEFAULT_ACCENT;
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
        var curAccent = DEFAULT_ACCENT;
        try {
          localStorage.setItem(THEME_KEY, next);
          curAccent = localStorage.getItem(ACCENT_KEY) || DEFAULT_ACCENT;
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
