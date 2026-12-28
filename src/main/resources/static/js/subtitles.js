// JP-VN Translate (Spring Boot) · Điều phối phòng họp STOMP WebSocket, Presence, Phụ đề 2 cấp & Demo
(function () {
  var roomRoot = document.querySelector('.room');
  if (!roomRoot) return;

  var roomCode = roomRoot.getAttribute('data-room-code') || '';
  var roomToken = sessionStorage.getItem('jpvn.token.' + roomCode) || '';
  var SPEECH_LOCALE = { vi: 'vi-VN', ja: 'ja-JP', en: 'en-US', ko: 'ko-KR', zh: 'zh-CN' };

  function roomHeaders(extra) {
    var h = extra ? Object.assign({}, extra) : {};
    if (roomToken) h['X-Room-Token'] = roomToken;
    return h;
  }

  var selfIsJp = roomRoot.getAttribute('data-self-jp') === 'true';
  var selfLangCode = roomRoot.getAttribute('data-self-lang-code') || (selfIsJp ? 'ja' : 'vi');
  var targetLangCode = roomRoot.getAttribute('data-target-lang-code') || (selfLangCode === 'vi' ? 'ja' : 'vi');
  var selfLangSelect = document.getElementById('selfLangSelect');
  var targetLangSelect = document.getElementById('targetLangSelect');
  var toneSelect = document.getElementById('toneSelect');
  var roomFullModal = document.getElementById('roomFullModal');
  var mediaAlert = document.getElementById('mediaAlert');
  var latencyBadge = document.getElementById('latencyBadge');
  var latencyValue = document.getElementById('latencyValue');
  var wsStatus = document.getElementById('wsStatus');

  var displayName = (localStorage.getItem('jpvn.displayName') || '').trim();
  var nameGateModal = document.getElementById('nameGateModal');
  var nameGateForm = document.getElementById('nameGateForm');
  var nameGateInput = document.getElementById('nameGateInput');
  var selfNameTag = document.getElementById('selfNameTag');
  var selfAvatar = document.getElementById('selfAvatar');
  var selfHostBadge = document.getElementById('selfHostBadge');
  var partnerNameTag = document.getElementById('partnerNameTag');
  var partnerHostBadge = document.getElementById('partnerHostBadge');

  var urlParams = new URLSearchParams(window.location.search);
  var isHost = urlParams.get('host') === '1' || sessionStorage.getItem('jpvn.host.' + roomCode) === '1';
  if (isHost) {
    sessionStorage.setItem('jpvn.host.' + roomCode, '1');
    if (selfHostBadge) selfHostBadge.classList.remove('hidden');
  } else {
    var hostNameAttr = roomRoot.getAttribute('data-host-name') || '';
    if (hostNameAttr && partnerNameTag) partnerNameTag.textContent = hostNameAttr;
    if (partnerHostBadge) partnerHostBadge.classList.remove('hidden');
  }

  function applySelfName() {
    var shown = displayName || 'Bạn';
    if (selfNameTag) selfNameTag.textContent = shown;
    if (selfAvatar) selfAvatar.textContent = shown.slice(0, 1).toUpperCase();
  }
  applySelfName();
  if (!displayName && nameGateModal) {
    nameGateModal.classList.remove('hidden');
    if (nameGateInput) setTimeout(function () { nameGateInput.focus(); }, 100);
  }
  if (nameGateForm && nameGateInput) {
    nameGateForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = (nameGateInput.value || '').trim();
      if (!v) return;
      displayName = v;
      localStorage.setItem('jpvn.displayName', v);
      applySelfName();
      if (nameGateModal) nameGateModal.classList.add('hidden');
    });
  }

  function genId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'u-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8);
  }
  function showAlert(msg) {
    if (!mediaAlert) return;
    mediaAlert.textContent = msg;
    mediaAlert.classList.remove('hidden');
  }
  function clearAlert() {
    if (!mediaAlert) return;
    mediaAlert.classList.add('hidden');
    mediaAlert.textContent = '';
  }
  function nowTime() { return new Date().toTimeString().slice(0, 8); }
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function updateLatency(seconds) {
    if (!latencyValue || !latencyBadge) return;
    latencyValue.textContent = seconds.toFixed(1).replace('.', ',') + ' s';
    latencyBadge.classList.remove('warn', 'slow');
    if (seconds >= 4.0) latencyBadge.classList.add('slow');
    else if (seconds >= 2.0) latencyBadge.classList.add('warn');
  }

  var clientId = sessionStorage.getItem('jpvn.clientId') || ('c-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8));
  sessionStorage.setItem('jpvn.clientId', clientId);

  var stompSocket = null;
  var stompReconnectTimer = null;
  var asrCtrl = null;
  var rtcCtrl = null;

  function sendStompRtc(msg) {
    if (!stompSocket || stompSocket.readyState !== WebSocket.OPEN) return;
    msg.senderId = clientId;
    var payload = JSON.stringify(msg);
    var tokHeader = roomToken ? ('X-Room-Token:' + roomToken + '\n') : '';
    stompSocket.send('SEND\ndestination:/app/rooms/' + roomCode + '/rtc\ncontent-type:application/json\n' + tokHeader + '\n' + payload + '\0');
  }

  var planChatCtrl = window.createSpringPlanChatController({
    roomRoot: roomRoot,
    roomCode: roomCode,
    roomHeaders: roomHeaders,
    showAlert: showAlert
  });

  rtcCtrl = window.createSpringRtcController({
    roomCode: roomCode,
    clientId: clientId,
    roomHeaders: roomHeaders,
    sendStompRtc: sendStompRtc,
    getStreams: function () { return asrCtrl ? asrCtrl.getStreams() : {}; },
    stopCam: function () { if (asrCtrl) asrCtrl.stopCam(); },
    showAlert: showAlert,
    clearAlert: clearAlert
  });

  asrCtrl = window.createSpringAsrController({
    roomCode: roomCode,
    SPEECH_LOCALE: SPEECH_LOCALE,
    roomHeaders: roomHeaders,
    getState: function () {
      return {
        displayName: displayName || 'Bạn',
        selfLangCode: selfLangCode,
        targetLangCode: targetLangCode,
        selfIsJp: selfIsJp,
        tone: toneSelect ? toneSelect.value : 'polite',
        glossary: (localStorage.getItem('jpvn.roomGlossary') || '').trim()
      };
    },
    setLangState: function (lang, isJp) { selfLangCode = lang; selfIsJp = isJp; },
    genId: genId,
    nowTime: nowTime,
    showAlert: showAlert,
    clearAlert: clearAlert,
    renderSubtitleEvent: function (ev) { renderSubtitleEvent(ev); },
    sendUtterance: function (text, prov, id) { return sendUtterance(text, prov, id); },
    onMediaChanged: function () { if (rtcCtrl) rtcCtrl.startOfferNegotiation(); },
    onClearVideoTrack: function () { if (rtcCtrl) rtcCtrl.clearVideoTrack(); }
  });

  if (selfLangSelect) {
    selfLangSelect.value = selfLangCode;
    selfLangSelect.addEventListener('change', function () {
      selfLangCode = selfLangSelect.value || 'vi';
      selfIsJp = selfLangCode === 'ja';
      if (targetLangCode === selfLangCode) {
        targetLangCode = selfLangCode === 'vi' ? 'ja' : 'vi';
        if (targetLangSelect) targetLangSelect.value = targetLangCode;
      }
      if (asrCtrl) asrCtrl.restartRecognition();
    });
  }
  if (targetLangSelect) {
    targetLangSelect.value = targetLangCode;
    targetLangSelect.addEventListener('change', function () {
      targetLangCode = targetLangSelect.value || 'ja';
    });
  }

  // Presence & Room Token
  fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: clientId, leaving: false })
  })
    .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
    .then(function (res) {
      if (!res.ok && res.data && res.data.isFull && roomFullModal) {
        roomFullModal.classList.remove('hidden');
        return;
      }
      if (res.ok && res.data && (res.data.roomToken || res.data.token)) {
        roomToken = res.data.roomToken || res.data.token;
        sessionStorage.setItem('jpvn.token.' + roomCode, roomToken);
        document.querySelectorAll('a[href*="/transcript.txt"]').forEach(function (a) {
          var base = a.getAttribute('href').split('?')[0];
          a.setAttribute('href', base + '?token=' + encodeURIComponent(roomToken));
        });
        connectStomp();
      }
    })
    .catch(function () {});

  fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/status')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) { if (data && asrCtrl) asrCtrl.setCloudAsrEnabled(!!data.cloudAsrEnabled); })
    .catch(function () {});

  function connectStomp() {
    if (stompSocket && (stompSocket.readyState === WebSocket.OPEN || stompSocket.readyState === WebSocket.CONNECTING)) return;
    var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    try { stompSocket = new WebSocket(proto + '//' + window.location.host + '/ws'); } catch (_) { return; }

    stompSocket.onopen = function () {
      var tokHeader = roomToken ? ('X-Room-Token:' + roomToken + '\n') : '';
      stompSocket.send('CONNECT\naccept-version:1.2\nhost:' + window.location.host + '\n' + tokHeader + '\n\0');
    };

    stompSocket.onmessage = function (ev) {
      var frames = String(ev.data).split('\0');
      for (var i = 0; i < frames.length; i++) {
        var frame = frames[i].trim();
        if (!frame) continue;
        if (frame.indexOf('CONNECTED') === 0) {
          if (wsStatus) { wsStatus.textContent = 'WS: Đã kết nối'; wsStatus.classList.add('ok'); }
          var tokHeader = roomToken ? ('X-Room-Token:' + roomToken + '\n') : '';
          stompSocket.send('SUBSCRIBE\nid:sub-room\ndestination:/topic/rooms/' + roomCode + '/subtitles\n' + tokHeader + '\n\0');
          stompSocket.send('SUBSCRIBE\nid:sub-rtc\ndestination:/topic/rooms/' + roomCode + '/rtc\n' + tokHeader + '\n\0');
          sendStompRtc({ type: 'rtc-ready' });
        } else if (frame.indexOf('MESSAGE') === 0) {
          var bodyIdx = frame.indexOf('\n\n');
          if (bodyIdx !== -1) {
            try {
              var payload = JSON.parse(frame.slice(bodyIdx + 2));
              if (payload && payload.type && payload.type.indexOf('rtc-') === 0) {
                if (rtcCtrl) rtcCtrl.handleSignal(payload);
              } else {
                renderSubtitleEvent(payload);
              }
            } catch (_) {}
          }
        }
      }
    };

    stompSocket.onclose = function () {
      if (wsStatus) { wsStatus.textContent = 'WS: Mất kết nối…'; wsStatus.classList.remove('ok'); }
      stompReconnectTimer = setTimeout(connectStomp, 2500);
    };
  }
  if (roomToken) connectStomp();

  // Copy mã / link & TTS
  var copyCodeBtn = document.getElementById('copyCodeBtn');
  var copyLabel = document.getElementById('copyLabel');
  var copyLinkBtn = document.getElementById('copyLinkBtn');
  var copyLinkLabel = document.getElementById('copyLinkLabel');
  var ttsToggleBtn = document.getElementById('ttsToggleBtn');
  var ttsBtnText = document.getElementById('ttsBtnText');
  var ttsEnabled = false;
  var spokenUtteranceIds = {};

  function flashCopied() {
    if (!copyLabel) return;
    copyLabel.textContent = 'Đã chép ✓';
    setTimeout(function () { copyLabel.textContent = 'Chép mã'; }, 1800);
  }
  function flashLinkCopied() {
    if (!copyLinkLabel) return;
    copyLinkLabel.textContent = 'Đã chép link ✓';
    setTimeout(function () { copyLinkLabel.textContent = 'Chép link mời'; }, 1800);
  }
  if (copyCodeBtn) {
    copyCodeBtn.addEventListener('click', function () {
      var code = copyCodeBtn.getAttribute('data-code') || '';
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(flashCopied, flashCopied);
      else flashCopied();
    });
  }
  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', function () {
      var url = window.location.origin + '/rooms/' + encodeURIComponent(roomCode);
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(flashLinkCopied, flashLinkCopied);
      else flashLinkCopied();
    });
  }

  function speakTranslation(text, targetLang) {
    if (!ttsEnabled || !text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = SPEECH_LOCALE[targetLang] || 'ja-JP';
      u.rate = 1.02;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }
  if (ttsToggleBtn) {
    ttsToggleBtn.addEventListener('click', function () {
      ttsEnabled = !ttsEnabled;
      ttsToggleBtn.classList.toggle('active', ttsEnabled);
      ttsToggleBtn.setAttribute('aria-pressed', String(ttsEnabled));
      if (ttsBtnText) ttsBtnText.textContent = ttsEnabled ? 'Đọc dịch (TTS): Bật' : 'Đọc dịch (TTS): Tắt';
      if (!ttsEnabled && window.speechSynthesis) window.speechSynthesis.cancel();
    });
  }

  // Phụ đề 2 cấp & Demo
  var DEMO_PAIRS = [
    { vi: 'Hôm nay mình muốn bàn về lịch làm việc tuần sau.', jp: '今日は来週のスケジュールについて話したいです。', speaker: 'Bạn', latency: 1.3 },
    { vi: 'Vâng, bên tôi đã chuẩn bị sẵn tài liệu cuộc họp.', jp: 'はい、こちらで会議の資料を準備しておきました。', speaker: 'Đối phương', latency: 1.7 },
    { vi: 'Bên mình có thể gửi bản cập nhật trước thứ Sáu.', jp: '金曜日までに更新版を送ることができます。', speaker: 'Bạn', latency: 1.5 },
    { vi: 'Tuyệt vời, thứ Năm tuần sau bạn có rảnh không?', jp: '素晴らしいですね。来週の木曜日は空いていますか？', speaker: 'Đối phương', latency: 2.1 }
  ];
  var captionsWrap = document.querySelector('.captions-wrap');
  var captionsScroll = document.getElementById('captionsScroll');
  var captionsList = document.getElementById('captionsList');
  var scrollLatestBtn = document.getElementById('scrollLatestBtn');
  var showOrig = document.getElementById('showOrig');
  var quickSendForm = document.getElementById('quickSendForm');
  var quickTextInput = document.getElementById('quickTextInput');
  var quickSendBtn = document.getElementById('quickSendBtn');
  var demoToggleBtn = document.getElementById('demoToggleBtn');
  var demoBtnText = document.getElementById('demoBtnText');
  var clearCaptionsBtn = document.getElementById('clearCaptionsBtn');
  var demoIndex = 0;
  var demoEnabled = false;
  var demoTimer = null;
  var pendingTimeout = null;
  var autoScroll = true;

  function applyShowOrig() {
    if (captionsWrap && showOrig) captionsWrap.classList.toggle('hide-orig', !showOrig.checked);
  }
  if (showOrig) { showOrig.addEventListener('change', applyShowOrig); applyShowOrig(); }

  if (captionsScroll) {
    captionsScroll.addEventListener('scroll', function () {
      var nearBottom = captionsScroll.scrollHeight - captionsScroll.scrollTop - captionsScroll.clientHeight < 36;
      autoScroll = nearBottom;
      if (scrollLatestBtn) scrollLatestBtn.classList.toggle('hidden', autoScroll);
    });
  }
  if (scrollLatestBtn) {
    scrollLatestBtn.addEventListener('click', function () {
      autoScroll = true;
      if (captionsScroll) captionsScroll.scrollTop = captionsScroll.scrollHeight;
      scrollLatestBtn.classList.add('hidden');
    });
  }

  function renderSubtitleEvent(ev) {
    if (!captionsList || !ev) return;
    var empty = captionsList.querySelector('.cap-empty');
    if (empty) empty.remove();

    var safeId = ev.utteranceId ? String(ev.utteranceId) : '';
    var escId = (safeId && window.CSS && CSS.escape) ? CSS.escape(safeId) : safeId.replace(/["\\]/g, '\\$&');
    var row = safeId ? captionsList.querySelector('.cap-row[data-utterance-id="' + escId + '"]') : null;
    if (!row) {
      row = document.createElement('div');
      if (ev.utteranceId) row.setAttribute('data-utterance-id', ev.utteranceId);
      captionsList.appendChild(row);
    }

    row.className = 'cap-row' + (ev.provisional ? ' provisional' : '');
    var origIsJp = ev.sourceLang === 'ja';
    var transIsJp = ev.targetLang === 'ja';
    var timeLabel = ev.time || nowTime();
    var latSec = ev.latencyMs ? (ev.latencyMs / 1000) : null;
    if (latSec !== null) updateLatency(latSec);

    var origCell = document.createElement('div');
    origCell.className = 'cap-cell cap-orig-col';
    origCell.innerHTML =
      '<div class="cap-meta"><span>' + escapeHtml(ev.speaker || 'Bạn') + '</span><span>·</span><span>' + escapeHtml(timeLabel) + '</span>' +
      (ev.provisional ? '<span class="cap-badge-prov">· Bản tạm thời</span>' : '') + '</div>' +
      '<div class="cap-text' + (origIsJp ? ' jp' : '') + '"></div>';
    origCell.querySelector('.cap-text').textContent = ev.originalText || '';

    var transCell = document.createElement('div');
    transCell.className = 'cap-cell';
    var metaRight = ev.provisional ? 'Đang dịch…' : ('Đã chốt' + (latSec !== null ? ' · ' + latSec.toFixed(1).replace('.', ',') + ' s' : ''));
    transCell.innerHTML =
      '<div class="cap-meta"><span>' + escapeHtml(metaRight) + '</span></div>' +
      '<div class="cap-text' + (transIsJp ? ' jp' : '') + '"></div>';
    transCell.querySelector('.cap-text').textContent = ev.translatedText || '';

    row.innerHTML = '';
    row.appendChild(origCell);
    row.appendChild(transCell);
    row.title = 'Bấm để hỏi trợ lý song ngữ về câu này (F08)';
    row.onclick = function () { planChatCtrl.setChatFocus(ev.originalText || ''); };
    if (autoScroll && captionsScroll) captionsScroll.scrollTop = captionsScroll.scrollHeight;

    if (!ev.provisional && ev.utteranceId && !spokenUtteranceIds[ev.utteranceId]) {
      spokenUtteranceIds[ev.utteranceId] = true;
      speakTranslation(ev.translatedText, ev.targetLang);
    }
  }

  function sendUtterance(text, provisional, utteranceId) {
    if (!text || !text.trim()) return Promise.resolve();
    return fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/utterance', {
      method: 'POST',
      headers: roomHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        text: text.trim(),
        speaker: displayName || 'Bạn',
        langHint: selfLangCode,
        targetLang: targetLangCode,
        tone: toneSelect ? toneSelect.value : 'polite',
        glossary: (localStorage.getItem('jpvn.roomGlossary') || '').trim(),
        provisional: !!provisional,
        utteranceId: utteranceId || genId()
      })
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (d) {
          if (!r.ok && d && d.error) {
            showAlert(d.error);
            if (r.status === 403 && d.expired) planChatCtrl.markExpired();
            return null;
          }
          return d;
        });
      })
      .then(function (ev) { if (ev && ev.utteranceId) renderSubtitleEvent(ev); })
      .catch(function () {});
  }

  if (quickSendForm && quickTextInput) {
    quickSendForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = quickTextInput.value.trim();
      if (!text) return;
      quickTextInput.value = '';
      if (quickSendBtn) quickSendBtn.disabled = true;
      sendUtterance(text, false, genId()).finally(function () {
        if (quickSendBtn) quickSendBtn.disabled = false;
        quickTextInput.focus();
      });
    });
  }

  function stepDemo() {
    if (!demoEnabled) return;
    var pair = DEMO_PAIRS[demoIndex % DEMO_PAIRS.length];
    demoIndex++;
    var id = genId();
    var origFull = selfIsJp ? pair.jp : pair.vi;
    var transFull = selfIsJp ? pair.vi : pair.jp;
    renderSubtitleEvent({
      utteranceId: id, speaker: pair.speaker,
      sourceLang: selfIsJp ? 'ja' : 'vi', targetLang: selfIsJp ? 'vi' : 'ja',
      originalText: origFull.slice(0, Math.ceil(origFull.length * 0.55)) + '…',
      translatedText: transFull.slice(0, Math.ceil(transFull.length * 0.55)) + '…',
      provisional: true, latencyMs: Math.round(Math.max(0.8, pair.latency - 0.5) * 1000), time: nowTime()
    });
    pendingTimeout = setTimeout(function () {
      renderSubtitleEvent({
        utteranceId: id, speaker: pair.speaker,
        sourceLang: selfIsJp ? 'ja' : 'vi', targetLang: selfIsJp ? 'vi' : 'ja',
        originalText: origFull, translatedText: transFull,
        provisional: false, latencyMs: Math.round(pair.latency * 1000), time: nowTime()
      });
    }, 1200);
  }

  function stopDemoLoop() {
    if (demoTimer) { clearInterval(demoTimer); demoTimer = null; }
    if (pendingTimeout) { clearTimeout(pendingTimeout); pendingTimeout = null; }
  }

  if (demoToggleBtn) {
    demoToggleBtn.addEventListener('click', function () {
      demoEnabled = !demoEnabled;
      demoToggleBtn.classList.toggle('active', demoEnabled);
      demoToggleBtn.setAttribute('aria-pressed', String(demoEnabled));
      if (demoBtnText) demoBtnText.textContent = demoEnabled ? 'Phụ đề mẫu: Bật' : 'Phụ đề mẫu: Tắt';
      if (demoEnabled) { stepDemo(); stopDemoLoop(); demoTimer = setInterval(stepDemo, 4200); }
      else stopDemoLoop();
    });
  }
  if (clearCaptionsBtn && captionsList) {
    clearCaptionsBtn.addEventListener('click', function () {
      captionsList.innerHTML = '<div class="cap-empty">Chưa có phụ đề. Bật micro, nhập câu bên dưới hoặc bật phụ đề mẫu.</div>';
    });
  }

  window.addEventListener('beforeunload', function () {
    if (roomToken) {
      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/presence', {
        method: 'POST',
        headers: roomHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ clientId: clientId, leaving: true }),
        keepalive: true
      }).catch(function () {});
    }
    if (asrCtrl) { asrCtrl.stopMic(); asrCtrl.stopCam(); }
    if (rtcCtrl) { rtcCtrl.stopDaily(); rtcCtrl.closeRtc(); }
    planChatCtrl.stop();
    stopDemoLoop();
    if (stompReconnectTimer) clearTimeout(stompReconnectTimer);
    if (stompSocket) { try { stompSocket.close(); } catch (_) {} }
  });
})();
