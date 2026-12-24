// JP-VN Translate · Trợ lý đọc giọng nói (Neural AI TTS với tự động dự phòng giọng trình duyệt tốt nhất)
(function () {
  var LANG_SPEECH = {
    vi: 'vi-VN',
    ja: 'ja-JP',
    en: 'en-US',
    ko: 'ko-KR',
    zh: 'zh-CN'
  };

  var NEURAL_KEY = 'jpvn.neuralTts';
  var neuralEnabled = false;
  try { neuralEnabled = localStorage.getItem(NEURAL_KEY) === '1'; } catch (_) {}

  var serverHasNeural = true;
  var activeAudio = null;
  var blobCache = new Map();

  function pickBestVoice(langCode) {
    if (!window.speechSynthesis || !window.speechSynthesis.getVoices) return null;
    var voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    var target = (LANG_SPEECH[langCode] || langCode || 'ja-JP').toLowerCase();
    var prefix = target.split('-')[0];
    var matching = voices.filter(function (v) {
      var l = (v.lang || '').toLowerCase();
      return l === target || l.indexOf(prefix + '-') === 0 || l === prefix;
    });
    if (!matching.length) return null;
    var score = function (v) {
      var n = (v.name || '').toLowerCase();
      var s = 0;
      if ((v.lang || '').toLowerCase() === target) s += 10;
      if (n.indexOf('natural') !== -1 || n.indexOf('neural') !== -1) s += 20;
      if (n.indexOf('google') !== -1) s += 15;
      if (n.indexOf('microsoft') !== -1 && n.indexOf('online') !== -1) s += 18;
      if (!v.localService) s += 5;
      return s;
    };
    matching.sort(function (a, b) { return score(b) - score(a); });
    return matching[0];
  }

  function stop() {
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (_) {}
      activeAudio = null;
    }
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
  }

  function speakBrowser(text, langCode, rate) {
    if (!window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var bcp = LANG_SPEECH[langCode] || langCode || 'ja-JP';
      u.lang = bcp;
      u.rate = rate || 1.02;
      var voice = pickBestVoice(langCode);
      if (voice) u.voice = voice;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  function playBlobUrl(url) {
    stop();
    var audio = new Audio(url);
    activeAudio = audio;
    audio.onended = function () { if (activeAudio === audio) activeAudio = null; };
    audio.onerror = function () { if (activeAudio === audio) activeAudio = null; };
    var p = audio.play();
    if (p && p.catch) p.catch(function () {});
  }

  function speak(text, langCode, opts) {
    var clean = String(text || '').trim();
    if (!clean) return;
    var options = opts || {};
    var useNeural = typeof options.neural === 'boolean' ? options.neural : neuralEnabled;
    var rate = options.rate || 1.02;

    if (!useNeural || !serverHasNeural || clean.length > 500) {
      speakBrowser(clean, langCode, rate);
      return;
    }

    var cacheKey = (langCode || 'ja') + '|' + clean;
    if (blobCache.has(cacheKey)) {
      playBlobUrl(blobCache.get(cacheKey));
      return;
    }

    fetch('/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: clean, lang: langCode || 'ja' })
    })
      .then(function (r) {
        var ct = (r.headers.get('content-type') || '').toLowerCase();
        if (r.ok && ct.indexOf('audio/') === 0) {
          return r.blob().then(function (blob) {
            var url = URL.createObjectURL(blob);
            if (blobCache.size >= 25) {
              var firstKey = blobCache.keys().next().value;
              try { URL.revokeObjectURL(blobCache.get(firstKey)); } catch (_) {}
              blobCache.delete(firstKey);
            }
            blobCache.set(cacheKey, url);
            playBlobUrl(url);
          });
        }
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (d && d.fallbackBrowser) serverHasNeural = false;
          speakBrowser(clean, langCode, rate);
        });
      })
      .catch(function () { speakBrowser(clean, langCode, rate); });
  }

  function setNeural(on) {
    neuralEnabled = !!on;
    try { localStorage.setItem(NEURAL_KEY, neuralEnabled ? '1' : '0'); } catch (_) {}
  }

  function isNeural() { return neuralEnabled; }

  // Khởi động sớm danh sách voices trên Chrome/Edge
  if (window.speechSynthesis && window.speechSynthesis.getVoices) {
    try { window.speechSynthesis.getVoices(); } catch (_) {}
  }

  window.jpvnTts = {
    speak: speak,
    stop: stop,
    setNeural: setNeural,
    isNeural: isNeural
  };
})();
