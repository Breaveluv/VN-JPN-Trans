// JP-VN Translate · Cloudflare Worker Room Client (WebSocket realtime + Mic/Cam + Daily + JA<->VI)
(function () {
  function normalizeRoomCode(val) {
    var clean = (val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return clean.length === 8 ? (clean.slice(0, 4) + '-' + clean.slice(4)) : (val || '').trim().toUpperCase();
  }

  var params = new URLSearchParams(window.location.search);
  var roomCode = normalizeRoomCode(params.get('code'));
  if (!roomCode) {
    window.location.href = '/';
    return;
  }

  var displayName = (params.get('name') || localStorage.getItem('jpvn.displayName') || '').trim();
  if (displayName) {
    localStorage.setItem('jpvn.displayName', displayName);
  }
  var partnerDisplayName = '';

  var roomFullModal = document.getElementById('roomFullModal');
  var roomFullDesc = document.getElementById('roomFullDesc');
  var nameGateModal = document.getElementById('nameGateModal');
  var nameGateForm = document.getElementById('nameGateForm');
  var nameGateInput = document.getElementById('nameGateInput');
  var passwordGateField = document.getElementById('passwordGateField');
  var passwordGateInput = document.getElementById('passwordGateInput');
  var gateError = document.getElementById('gateError');
  var selfNameTag = document.getElementById('selfNameTag');
  var selfAvatar = document.getElementById('selfAvatar');
  var selfHostBadge = document.getElementById('selfHostBadge');
  var partnerNameTag = document.getElementById('partnerNameTag');
  var partnerAvatar = document.getElementById('partnerAvatar');
  var partnerHostBadge = document.getElementById('partnerHostBadge');
  var roomRequiresPassword = false;

  var isHost = params.get('host') === '1' || sessionStorage.getItem('jpvn.host.' + roomCode) === '1';
  if (isHost) {
    sessionStorage.setItem('jpvn.host.' + roomCode, '1');
    if (selfHostBadge) selfHostBadge.classList.remove('hidden');
  }

  function setHostUiVisibility(activeHost) {
    isHost = !!activeHost;
    if (selfHostBadge) selfHostBadge.classList.toggle('hidden', !isHost);
    if (typeof hostToolsTitle !== 'undefined' && hostToolsTitle) hostToolsTitle.classList.toggle('hidden', !isHost);
    if (typeof hostLockBtn !== 'undefined' && hostLockBtn) hostLockBtn.classList.toggle('hidden', !isHost);
    if (typeof hostMuteBtn !== 'undefined' && hostMuteBtn) hostMuteBtn.classList.toggle('hidden', !isHost);
    if (typeof hostKickBtn !== 'undefined' && hostKickBtn) hostKickBtn.classList.toggle('hidden', !isHost);
  }

  var timeLimitExportBtn = document.getElementById('timeLimitExportBtn');
  var topExportLink = document.getElementById('exportTxtLink');
  var exportSrtLink = document.getElementById('exportSrtLink');
  var exportVttLink = document.getElementById('exportVttLink');
  var roomToken = sessionStorage.getItem('jpvn.token.' + roomCode) || '';

  function roomHeaders(extra) {
    var h = extra ? Object.assign({}, extra) : {};
    if (roomToken) h['x-room-token'] = roomToken;
    return h;
  }

  function updateExportLinks() {
    var base = '/api/rooms/' + encodeURIComponent(roomCode);
    var qs = roomToken ? ('?token=' + encodeURIComponent(roomToken)) : '';
    var href = base + '/transcript.txt' + qs;
    if (timeLimitExportBtn) timeLimitExportBtn.href = href;
    if (topExportLink) topExportLink.href = href;
    if (exportSrtLink) exportSrtLink.href = base + '/transcript.srt' + qs;
    if (exportVttLink) exportVttLink.href = base + '/transcript.vtt' + qs;
  }
  updateExportLinks();

  [topExportLink, timeLimitExportBtn, exportSrtLink, exportVttLink].forEach(function (linkEl) {
    if (!linkEl) return;
    linkEl.addEventListener('click', function (e) {
      if (!roomToken) {
        e.preventDefault();
        showAlert('Đang xác thực quyền truy cập phòng, vui lòng thử xuất file lại sau 1 giây.');
      }
    });
  });

  var asrCtrl = null;
  var chatCtrl = null;
  var captionsCtrl = null;
  function stopMic() { if (asrCtrl) asrCtrl.stopMic(); }
  function stopCam() { if (asrCtrl) asrCtrl.stopCam(); }
  function stopScreenShare() { if (asrCtrl) asrCtrl.stopScreenShare(); }
  function renderSubtitleEvent(ev) { if (captionsCtrl) captionsCtrl.renderSubtitleEvent(ev); }
  function sendUtterance(text, prov, id) { return captionsCtrl ? captionsCtrl.sendUtterance(text, prov, id) : Promise.resolve(); }

  var planCtrl = window.createRoomPlanController({
    roomCode: roomCode,
    roomHeaders: roomHeaders,
    showAlert: function (m) { showAlert(m); },
    clearAlert: function () { clearAlert(); },
    onExpire: function () { stopMic(); },
    onLeave: function () { if (leaveRoomBtn) leaveRoomBtn.click(); }
  });

  function applySelfName() {
    var shown = displayName || 'Bạn';
    if (selfNameTag) selfNameTag.textContent = shown;
    if (selfAvatar) selfAvatar.textContent = shown.slice(0, 1).toUpperCase();
  }

  function applyPartnerName(name, partnerIsHost) {
    if (name) {
      partnerDisplayName = name;
      if (partnerNameTag) partnerNameTag.textContent = name;
      if (partnerAvatar) partnerAvatar.textContent = name.slice(0, 1).toUpperCase();
    }
    if (partnerHostBadge && typeof partnerIsHost === 'boolean') {
      partnerHostBadge.classList.toggle('hidden', !partnerIsHost);
    }
  }

  function openJoinGate(needPassword) {
    roomRequiresPassword = roomRequiresPassword || !!needPassword;
    if (nameGateInput && displayName) nameGateInput.value = displayName;
    if (passwordGateField) passwordGateField.classList.toggle('hidden', !roomRequiresPassword);
    if (nameGateModal) nameGateModal.classList.remove('hidden');
  }

  applySelfName();
  if (!displayName) {
    openJoinGate(false);
  }
  if (nameGateForm && nameGateInput) {
    nameGateForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (gateError) gateError.classList.add('hidden');
      var val = (nameGateInput.value || '').trim();
      if (!val) {
        if (gateError) { gateError.textContent = 'Vui lòng nhập tên hiển thị.'; gateError.classList.remove('hidden'); }
        nameGateInput.focus();
        return;
      }
      if (roomRequiresPassword && sessionStorage.getItem('jpvn.verified.' + roomCode) !== '1') {
        var pwd = passwordGateInput ? passwordGateInput.value.trim() : '';
        if (!pwd) {
          if (gateError) { gateError.textContent = 'Vui lòng nhập mật khẩu phòng.'; gateError.classList.remove('hidden'); }
          if (passwordGateInput) passwordGateInput.focus();
          return;
        }
        fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: pwd })
        })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
          .then(function (res) {
            if (!res.ok || !res.data.ok) {
              if (gateError) { gateError.textContent = (res.data && res.data.error) || 'Mật khẩu không đúng.'; gateError.classList.remove('hidden'); }
              return;
            }
            sessionStorage.setItem('jpvn.verified.' + roomCode, '1');
            var verifiedHost = Boolean(res.data && res.data.isHost);
            setHostUiVisibility(verifiedHost);
            if (!verifiedHost) sessionStorage.removeItem('jpvn.host.' + roomCode);
            if (res.data && res.data.token) {
              roomToken = res.data.token;
              sessionStorage.setItem('jpvn.token.' + roomCode, roomToken);
              updateExportLinks();
            }
            displayName = val;
            localStorage.setItem('jpvn.displayName', val);
            applySelfName();
            if (nameGateModal) nameGateModal.classList.add('hidden');
            connectWs();
            loadTranscript();
            sendSignal({ type: 'peer-info', name: displayName, isHost: isHost });
          })
          .catch(function () {
            if (gateError) { gateError.textContent = 'Không thể kết nối máy chủ để xác thực phòng.'; gateError.classList.remove('hidden'); }
          });
        return;
      }
      displayName = val;
      localStorage.setItem('jpvn.displayName', val);
      applySelfName();
      if (nameGateModal) nameGateModal.classList.add('hidden');
      sendSignal({ type: 'peer-info', name: displayName, isHost: isHost });
    });
  }

  var clientId = sessionStorage.getItem('jpvn.clientId');
  if (!clientId) {
    clientId = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : ('c-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8));
    sessionStorage.setItem('jpvn.clientId', clientId);
  }

  var LANG_INFO = {
    vi: { label: 'Tiếng Việt', speech: 'vi-VN', cjk: false },
    ja: { label: '日本語', speech: 'ja-JP', cjk: true },
    en: { label: 'English', speech: 'en-US', cjk: false },
    ko: { label: '한국어', speech: 'ko-KR', cjk: true },
    zh: { label: '中文', speech: 'zh-CN', cjk: true }
  };

  function toLangCode(val) {
    var l = (val || '').trim().toLowerCase();
    if (l === 'ja' || l.indexOf('日本') !== -1 || l.indexOf('nhật') !== -1) return 'ja';
    if (l === 'en' || l.indexOf('english') !== -1 || l.indexOf('anh') !== -1) return 'en';
    if (l === 'ko' || l.indexOf('한국') !== -1 || l.indexOf('hàn') !== -1) return 'ko';
    if (l === 'zh' || l.indexOf('中文') !== -1 || l.indexOf('trung') !== -1) return 'zh';
    return 'vi';
  }

  var initialLang = params.get('lang') || 'Tiếng Việt';
  var selfLangCode = toLangCode(initialLang);
  var targetLangCode = selfLangCode === 'vi' ? 'ja' : 'vi';
  var selfIsJp = selfLangCode === 'ja';

  var selfLangSelect = document.getElementById('selfLangSelect');
  var targetLangSelect = document.getElementById('targetLangSelect');
  var toneSelect = document.getElementById('toneSelect');
  if (selfLangSelect) selfLangSelect.value = selfLangCode;
  if (targetLangSelect) targetLangSelect.value = targetLangCode;

  document.title = 'Phòng ' + roomCode + ' · JP-VN';
  document.getElementById('roomCodeText').textContent = roomCode;
  document.getElementById('reconnectLink').href = '/reconnect.html?code=' + encodeURIComponent(roomCode) + '&attempt=1';
  updateExportLinks();

  function syncLangLabels() {
    selfIsJp = selfLangCode === 'ja';
    var sInfo = LANG_INFO[selfLangCode] || LANG_INFO.vi;
    var tInfo = LANG_INFO[targetLangCode] || LANG_INFO.ja;
    document.getElementById('selfLangLabel').textContent = sInfo.label;
    document.getElementById('selfLangLabel').className = sInfo.cjk ? 'jp' : '';
    document.getElementById('partnerLangLabel').textContent = tInfo.label;
    document.getElementById('partnerLangLabel').className = tInfo.cjk ? 'jp' : '';
    document.getElementById('origColTitle').textContent = 'Bản gốc · ' + sInfo.label;
    document.getElementById('transColTitle').textContent = 'Bản dịch · ' + tInfo.label;
  }
  syncLangLabels();

  var copyCodeBtn = document.getElementById('copyCodeBtn');
  var copyLabel = document.getElementById('copyLabel');
  var copyLinkBtn = document.getElementById('copyLinkBtn');
  var copyLinkLabel = document.getElementById('copyLinkLabel');
  var partnerStatusText = document.getElementById('partnerStatusText');
  var participantBadge = document.getElementById('participantBadge');
  var latencyBadge = document.getElementById('latencyBadge');
  var latencyValue = document.getElementById('latencyValue');
  var mediaAlert = document.getElementById('mediaAlert');
  var leaveRoomBtn = document.getElementById('leaveRoomBtn');
  var dailyToggleBtn = document.getElementById('dailyToggleBtn');

  var ttsToggleBtn = document.getElementById('ttsToggleBtn');
  var ttsBtnText = document.getElementById('ttsBtnText');
  var neuralTtsBtn = document.getElementById('neuralTtsBtn');
  var neuralTtsText = document.getElementById('neuralTtsText');
  var dailyEnabled = false;
  var wsStatus = document.getElementById('wsStatus');
  var ttsEnabled = false;

  var ws = null;
  var wsReconnectTimer = null;
  var wsPingTimer = null;

  function sendSignal(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      msg.senderId = clientId;
      try { ws.send(JSON.stringify(msg)); } catch (_e) {}
    }
  }

  var rtcCtrl = window.createRoomRtcController({
    roomCode: roomCode,
    clientId: clientId,
    roomHeaders: roomHeaders,
    sendSignal: sendSignal,
    getLocalStreams: function () { return asrCtrl ? asrCtrl.getStreams() : { videoStream: null, audioStream: null }; },
    stopCam: function () { stopCam(); },
    stopMic: function () { stopMic(); },
    showAlert: function (m) { showAlert(m); },
    clearAlert: function () { clearAlert(); }
  });
  function closeRtc() { rtcCtrl.closeRtc(); }
  function startOfferNegotiation() { rtcCtrl.startOfferNegotiation(); }
  function handleRtcSignal(msg) { rtcCtrl.handleSignal(msg); }

  function genId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'u-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8);
  }

  function showAlert(msg) {
    mediaAlert.textContent = msg;
    mediaAlert.classList.remove('hidden');
  }

  function clearAlert() {
    mediaAlert.classList.add('hidden');
    mediaAlert.textContent = '';
  }

  function nowTime() {
    return new Date().toTimeString().slice(0, 8);
  }

  var observedLatencies = [];

  function calcPercentile(arr, p) {
    if (!arr.length) return 0;
    var sorted = arr.slice().sort(function (a, b) { return a - b; });
    var idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
  }

  function updateLatency(seconds) {
    observedLatencies.push(seconds);
    if (observedLatencies.length > 100) observedLatencies.shift();
    var p50 = calcPercentile(observedLatencies, 50);
    var p95 = calcPercentile(observedLatencies, 95);
    var avg = observedLatencies.reduce(function (a, b) { return a + b; }, 0) / observedLatencies.length;
    if (observedLatencies.length >= 2) {
      latencyValue.textContent = seconds.toFixed(1).replace('.', ',') + ' s · P95 ' + p95.toFixed(1).replace('.', ',') + ' s';
    } else {
      latencyValue.textContent = seconds.toFixed(1).replace('.', ',') + ' s';
    }
    if (latencyBadge) {
      latencyBadge.title = 'Thống kê độ trễ phiên họp (' + observedLatencies.length + ' câu): TB '
        + avg.toFixed(2) + 's · P50 ' + p50.toFixed(2) + 's · P95 ' + p95.toFixed(2) + 's';
    }
    latencyBadge.classList.remove('warn', 'slow');
    if (seconds >= 4.0) latencyBadge.classList.add('slow');
    else if (seconds >= 2.0) latencyBadge.classList.add('warn');
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  var maxParticipants = 2;
  var roomLocked = false;
  var hostLockBtn = document.getElementById('hostLockBtn');
  var hostMuteBtn = document.getElementById('hostMuteBtn');
  var hostKickBtn = document.getElementById('hostKickBtn');

  chatCtrl = window.createRoomChatController({
    roomCode: roomCode,
    roomHeaders: roomHeaders,
    showAlert: showAlert,
    escapeHtml: escapeHtml
  });

  captionsCtrl = window.createRoomCaptionsController({
    roomCode: roomCode,
    clientId: clientId,
    LANG_INFO: LANG_INFO,
    roomHeaders: roomHeaders,
    getState: function () {
      return {
        displayName: displayName || 'Bạn',
        partnerDisplayName: partnerDisplayName,
        selfLangCode: selfLangCode,
        targetLangCode: targetLangCode,
        selfIsJp: selfIsJp,
        tone: toneSelect ? toneSelect.value : 'polite',
        glossary: chatCtrl ? chatCtrl.getActiveGlossary() : ''
      };
    },
    genId: genId,
    nowTime: nowTime,
    escapeHtml: escapeHtml,
    updateLatency: updateLatency,
    showAlert: showAlert,
    onExpired: function () { planCtrl.markExpired(); },
    onSpeak: function (txt, lang) { speakTranslation(txt, lang); },
    onSaveGlossary: function (orig, trans) { if (chatCtrl) chatCtrl.quickSaveToGlossary(orig, trans); },
    onFocusSentence: function (orig) { if (chatCtrl) chatCtrl.setChatFocus(orig); }
  });

  asrCtrl = window.createRoomAsrController({
    roomCode: roomCode,
    clientId: clientId,
    LANG_INFO: LANG_INFO,
    roomHeaders: roomHeaders,
    getState: function () {
      return {
        displayName: displayName || 'Bạn',
        selfLangCode: selfLangCode,
        targetLangCode: targetLangCode,
        tone: toneSelect ? toneSelect.value : 'polite',
        glossary: chatCtrl ? chatCtrl.getActiveGlossary() : ''
      };
    },
    genId: genId,
    nowTime: nowTime,
    showAlert: showAlert,
    clearAlert: clearAlert,
    onExpired: function () { planCtrl.markExpired(); },
    renderSubtitleEvent: function (ev) { renderSubtitleEvent(ev); },
    sendUtterance: function (text, prov, id) { return sendUtterance(text, prov, id); },
    onMediaChanged: startOfferNegotiation,
    onClearVideoTrack: function () { if (rtcCtrl && rtcCtrl.clearVideoTrack) rtcCtrl.clearVideoTrack(); }
  });

  function sendModeration(action) {
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/moderate', {
      method: 'POST',
      headers: roomHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ action: action })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok) { showAlert((res.data && res.data.error) || 'Không thể thực hiện thao tác chủ phòng.'); return; }
        if (typeof res.data.locked === 'boolean') {
          roomLocked = res.data.locked;
          if (hostLockBtn) hostLockBtn.textContent = roomLocked ? 'Mở khóa phòng' : 'Khóa phòng';
          showAlert(roomLocked ? 'Đã khóa phòng họp (không nhận thêm khách mới).' : 'Đã mở khóa phòng họp.');
        } else if (action === 'mute-all') {
          showAlert('Đã gửi lệnh tắt micro tất cả thành viên trong phòng.');
        } else if (action === 'kick') {
          showAlert('Đã mời thành viên rời khỏi phòng và thu hồi token truy cập cũ.');
        }
      })
      .catch(function () { showAlert('Không thể kết nối máy chủ để thực hiện thao tác chủ phòng.'); });
  }

  var hostToolsTitle = document.getElementById('hostToolsTitle');
  var moreDockBtn = document.getElementById('moreDockBtn');
  var moreDockMenu = document.getElementById('moreDockMenu');

  function closeMoreMenu() {
    if (!moreDockMenu || moreDockMenu.classList.contains('hidden')) return;
    moreDockMenu.classList.add('hidden');
    if (moreDockBtn) {
      moreDockBtn.setAttribute('aria-expanded', 'false');
      moreDockBtn.classList.remove('active');
    }
  }

  if (moreDockBtn && moreDockMenu) {
    moreDockBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = moreDockMenu.classList.toggle('hidden') === false;
      moreDockBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      moreDockBtn.classList.toggle('active', open);
    });
    moreDockMenu.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('button')) {
        closeMoreMenu();
      }
    });
    document.addEventListener('click', function (e) {
      if (!moreDockMenu.classList.contains('hidden') && !moreDockMenu.contains(e.target) && e.target !== moreDockBtn) {
        closeMoreMenu();
      }
    });
  }

  if (hostLockBtn) hostLockBtn.addEventListener('click', function () { sendModeration(roomLocked ? 'unlock' : 'lock'); });
  if (hostMuteBtn) hostMuteBtn.addEventListener('click', function () { sendModeration('mute-all'); });
  if (hostKickBtn) hostKickBtn.addEventListener('click', function () { if (confirm('Mời thành viên rời khỏi phòng họp này?')) sendModeration('kick'); });
  setHostUiVisibility(isHost);

  var lastParticipantCount = 1;

  function updatePresence(count, maxP) {
    if (maxP) maxParticipants = Number(maxP) || maxParticipants;
    if (typeof count === 'number' && !Number.isNaN(count)) {
      lastParticipantCount = Math.max(1, count);
    }
    var n = lastParticipantCount;
    if (participantBadge) {
      participantBadge.textContent = '● ' + n + '/' + maxParticipants;
      participantBadge.classList.toggle('ok', n >= 2);
    }
    if (partnerStatusText) {
      if (n >= 3) {
        partnerStatusText.textContent = 'Phòng nhóm ' + n + '/' + maxParticipants + ' người — Phụ đề đa ngôn ngữ đồng bộ tất cả thành viên';
      } else if (n === 2) {
        partnerStatusText.textContent = 'Đối phương đã vào phòng ✓ (đồng bộ phụ đề thời gian thực)';
      } else {
        partnerStatusText.textContent = 'Đang chờ đối phương vào phòng…';
      }
    }
    if (n >= 3 && dailyEnabled && rtcCtrl && rtcCtrl.startDaily && !rtcCtrl.isDailyActive()) {
      rtcCtrl.startDaily(true);
    }
  }

  var roomBlockedFull = false;

  function showRoomFullBlock() {
    roomBlockedFull = true;
    if (nameGateModal) nameGateModal.classList.add('hidden');
    var roomFullTitle = document.getElementById('roomFullTitle');
    if (roomFullTitle) roomFullTitle.textContent = 'Phòng đã đầy (' + maxParticipants + '/' + maxParticipants + ' người)';
    if (roomFullDesc) {
      roomFullDesc.textContent = 'Phòng ' + roomCode + ' đã đủ tối đa ' + maxParticipants + '/' + maxParticipants + ' người tham gia nên bạn không thể vào phòng này. Vui lòng quay về trang chủ để tạo phòng mới hoặc chọn phòng khác.';
    }
    if (roomFullModal) roomFullModal.classList.remove('hidden');
    if (ws) { try { ws.close(); } catch (_e) {} }
  }

  function loadTranscript() {
    if (!roomToken) return;
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/transcript', { headers: roomHeaders() })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && Array.isArray(data.entries)) {
          data.entries.forEach(function (entry) {
            if (captionsCtrl) captionsCtrl.markSpoken(entry.utteranceId);
            renderSubtitleEvent(entry);
          });
        }
      })
      .catch(function () {});
  }

  function ensurePublicRoomTokenAndConnect() {
    if (roomToken) {
      updateExportLinks();
      connectWs();
      loadTranscript();
      return;
    }
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: '' })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
      .then(function (res) {
        if (res.data && res.data.full) {
          showRoomFullBlock();
          return;
        }
        if (res.data && res.data.locked) {
          roomBlockedFull = true;
          showAlert(res.data.error || 'Phòng này đã được chủ phòng khóa, không nhận thêm thành viên.');
          return;
        }
        if (res.data && res.data.expired) {
          planCtrl.markExpired();
          return;
        }
        if (!res.ok || !res.data || !res.data.token) {
          if (res.data && res.data.hasPassword) {
            openJoinGate(true);
          } else {
            showAlert((res.data && res.data.error) || 'Không thể tham gia phòng họp này.');
          }
          return;
        }
        roomToken = res.data.token;
        sessionStorage.setItem('jpvn.token.' + roomCode, roomToken);
        sessionStorage.setItem('jpvn.verified.' + roomCode, '1');
        var verifiedHost = Boolean(res.data && res.data.isHost);
        setHostUiVisibility(verifiedHost);
        if (!verifiedHost) sessionStorage.removeItem('jpvn.host.' + roomCode);
        updateExportLinks();
        connectWs();
        loadTranscript();
      })
      .catch(function () {});
  }

  fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/status?t=' + Date.now(), { cache: 'no-store', headers: roomHeaders() })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data) return;
      if (asrCtrl) asrCtrl.setCloudAsrEnabled(!!data.cloudAsrEnabled);
      if (typeof data.maxParticipants === 'number') {
        maxParticipants = data.maxParticipants;
      }
      if (typeof data.isHost === 'boolean' && (roomToken || !data.isHost)) {
        setHostUiVisibility(data.isHost);
        if (!data.isHost) sessionStorage.removeItem('jpvn.host.' + roomCode);
      }
      if (!isHost && data.hostName && !partnerDisplayName) {
        applyPartnerName(data.hostName, true);
      }
      planCtrl.syncFromServer(data);
      if (!data.exists) {
        roomBlockedFull = true;
        showAlert('Phòng ' + roomCode + ' chưa được tạo hoặc đã đóng. Hãy kiểm tra lại mã phòng hoặc tạo phòng mới ở trang chủ.');
      } else if (data.expired) {
        planCtrl.markExpired();
      } else if (data.isFull && !roomToken) {
        showRoomFullBlock();
      } else if (data.locked && !roomToken) {
        roomBlockedFull = true;
        showAlert('Phòng này đã được chủ phòng khóa, không nhận thêm thành viên.');
      } else if (data.hasPassword && !roomToken) {
        openJoinGate(true);
      } else {
        ensurePublicRoomTokenAndConnect();
      }
      if (typeof data.locked === 'boolean') {
        roomLocked = data.locked;
        if (hostLockBtn) hostLockBtn.textContent = roomLocked ? 'Mở khóa phòng' : 'Khóa phòng';
      }
      if (typeof data.participants === 'number') {
        updatePresence(data.participants, data.maxParticipants);
      }
      if (chatCtrl && typeof data.remainingChatTurns === 'number') {
        chatCtrl.setRemainingTurns(data.remainingChatTurns);
      }
      dailyEnabled = Boolean(data.dailyEnabled);
      if (dailyToggleBtn && !dailyEnabled) {
        dailyToggleBtn.classList.add('hidden');
      }
      if (typeof data.participants === 'number' && data.participants >= 3 && dailyEnabled && rtcCtrl && rtcCtrl.startDaily) {
        rtcCtrl.startDaily(true);
      }
    })
    .catch(function () { ensurePublicRoomTokenAndConnect(); });

  // F05: Đọc bản dịch bằng giọng nói (Neural AI TTS / giọng trình duyệt tốt nhất) hỗ trợ 5 ngôn ngữ
  function speakTranslation(text, targetLang) {
    if (!ttsEnabled || !text) return;
    if (window.jpvnTts && typeof window.jpvnTts.speak === 'function') {
      window.jpvnTts.speak(text, targetLang || 'ja');
      return;
    }
    if (!window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var info = LANG_INFO[targetLang] || LANG_INFO.ja;
      u.lang = info.speech;
      u.rate = 1.02;
      window.speechSynthesis.speak(u);
    } catch (_e) {}
  }

  function syncNeuralBtn() {
    var on = Boolean(window.jpvnTts && window.jpvnTts.isNeural());
    if (neuralTtsBtn) {
      neuralTtsBtn.classList.toggle('active', on);
      neuralTtsBtn.setAttribute('aria-pressed', String(on));
    }
    if (neuralTtsText) neuralTtsText.textContent = on ? 'Giọng AI TTS: Bật' : 'Giọng AI TTS: Tắt';
  }
  syncNeuralBtn();
  if (neuralTtsBtn && window.jpvnTts) {
    neuralTtsBtn.addEventListener('click', function () {
      window.jpvnTts.setNeural(!window.jpvnTts.isNeural());
      syncNeuralBtn();
      showAlert(window.jpvnTts.isNeural()
        ? 'Đã ưu tiên giọng đọc AI tự nhiên (tự dự phòng sang giọng trình duyệt nếu server chưa có khóa OpenAI TTS).'
        : 'Đã chuyển về giọng đọc trình duyệt.');
    });
  }

  if (ttsToggleBtn) {
    ttsToggleBtn.addEventListener('click', function () {
      ttsEnabled = !ttsEnabled;
      ttsToggleBtn.classList.toggle('active', ttsEnabled);
      ttsToggleBtn.setAttribute('aria-pressed', String(ttsEnabled));
      if (ttsBtnText) ttsBtnText.textContent = ttsEnabled ? 'TTS: Bật' : 'TTS';
      if (!ttsEnabled) {
        if (window.jpvnTts) window.jpvnTts.stop();
        else if (window.speechSynthesis) window.speechSynthesis.cancel();
      }
    });
  }

  // WebSocket realtime kết nối Durable Object RoomHub
  function connectWs() {
    if (roomBlockedFull) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    var wsUrl = proto + '//' + window.location.host + '/ws?room=' + encodeURIComponent(roomCode)
      + '&lang=' + encodeURIComponent(selfLangCode)
      + (roomToken ? ('&token=' + encodeURIComponent(roomToken)) : '');
    ws = new WebSocket(wsUrl);

    ws.onopen = function () {
      wsStatus.textContent = 'WS: Đã kết nối';
      wsStatus.classList.add('ok');
      sendSignal({ type: 'peer-lang', lang: selfLangCode });
      if (displayName) sendSignal({ type: 'peer-info', name: displayName, isHost: isHost });
      sendSignal({ type: 'rtc-ready' });
      if (wsPingTimer) clearInterval(wsPingTimer);
      wsPingTimer = setInterval(function () {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try { ws.send('ping'); } catch (_e) {}
        }
      }, 25000);
    };
    ws.onmessage = function (ev) {
      try {
        var payload = JSON.parse(ev.data);
        if (payload.type === 'pong') return;
        if (payload.type === 'peer-info' && payload.senderId !== clientId && payload.name) {
          applyPartnerName(payload.name, Boolean(payload.isHost));
          if (!payload.reply && displayName) {
            sendSignal({ type: 'peer-info', name: displayName, isHost: isHost, reply: true });
          }
          return;
        }
        if (payload.type === 'plan-upgraded') {
          planCtrl.syncFromServer(payload);
          if (payload.maxParticipants) updatePresence(null, payload.maxParticipants);
          clearAlert();
          return;
        }
        if (payload.type === 'room-lock') {
          roomLocked = Boolean(payload.locked);
          if (hostLockBtn) hostLockBtn.textContent = roomLocked ? 'Mở khóa phòng' : 'Khóa phòng';
          showAlert(roomLocked ? 'Chủ phòng đã khóa phòng (không nhận thêm người mới).' : 'Chủ phòng đã mở khóa phòng.');
          return;
        }
        if (payload.type === 'host-mute' && !isHost) {
          stopMic();
          showAlert('Chủ phòng đã tắt micro của bạn.');
          return;
        }
        if (payload.type === 'host-kick' && !isHost) {
          allowUnload = true;
          stopMic(); stopScreenShare(); stopCam(); closeRtc();
          if (ws) try { ws.close(); } catch (_) {}
          alert('Bạn đã được chủ phòng mời rời khỏi phòng họp.');
          window.location.href = '/';
          return;
        }
        if (payload.type === 'room-expired') {
          planCtrl.markExpired();
          return;
        }
        if (payload.type === 'room-closed' && (payload.byAdmin || !isHost)) {
          allowUnload = true;
          roomBlockedFull = true;
          stopMic(); stopScreenShare(); stopCam(); closeRtc(); planCtrl.stop();
          if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
          if (ws) try { ws.onclose = null; ws.close(); } catch (_) {}
          showAlert(payload.message || 'Phòng họp đã được đóng.');
          setTimeout(function () {
            window.location.href = '/ended.html?code=' + encodeURIComponent(roomCode);
          }, 1800);
          return;
        }
        if (payload.type === 'presence') {
          updatePresence(payload.participants, payload.maxParticipants);
          if (payload.participants < 2) closeRtc();
          else if (displayName) sendSignal({ type: 'peer-info', name: displayName, isHost: isHost });
          return;
        }
        if (payload.type && payload.type.indexOf('rtc-') === 0) {
          handleRtcSignal(payload);
          return;
        }
        renderSubtitleEvent(payload);
      } catch (_e) {}
    };
    ws.onclose = function () {
      if (wsPingTimer) { clearInterval(wsPingTimer); wsPingTimer = null; }
      wsStatus.textContent = roomBlockedFull ? ('WS: Đã ngắt (' + maxParticipants + '/' + maxParticipants + ')') : 'WS: Đang nối lại…';
      wsStatus.classList.remove('ok');
      if (!roomBlockedFull) {
        wsReconnectTimer = setTimeout(connectWs, 2500);
      }
    };
  }

  copyCodeBtn.addEventListener('click', function () {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(roomCode).then(flashCopied, flashCopied);
    } else {
      flashCopied();
    }
  });
  function flashCopied() {
    copyLabel.textContent = 'Đã chép ✓';
    setTimeout(function () { copyLabel.textContent = 'Chép mã'; }, 1800);
  }

  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', function () {
      var inviteUrl = window.location.origin + '/room.html?code=' + encodeURIComponent(roomCode);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(inviteUrl).then(flashLinkCopied, flashLinkCopied);
      } else {
        flashLinkCopied();
      }
    });
  }

  function flashLinkCopied() {
    if (!copyLinkLabel) return;
    copyLinkLabel.textContent = 'Đã chép link ✓';
    setTimeout(function () { copyLinkLabel.textContent = 'Chép link mời'; }, 1800);
  }

  var allowUnload = false;
  var hostLeaveModal = document.getElementById('hostLeaveModal');
  var hostStayBtn = document.getElementById('hostStayBtn');
  var hostTempLeaveBtn = document.getElementById('hostTempLeaveBtn');
  var hostCloseRoomBtn = document.getElementById('hostCloseRoomBtn');

  function performLeave(closeRoom, keepOpen) {
    allowUnload = true;
    stopMic(); stopScreenShare(); stopCam(); rtcCtrl.stopDaily(); closeRtc(); planCtrl.stop();
    if (wsPingTimer) { clearInterval(wsPingTimer); wsPingTimer = null; }
    if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
    if (ws) {
      try { ws.onclose = null; ws.close(1000, 'leave'); } catch (_e) {}
      ws = null;
    }
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/leave', {
      method: 'POST',
      headers: roomHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ closeRoom: !!closeRoom, keepOpen: !!keepOpen })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (keepOpen) {
          window.location.href = '/';
          return;
        }
        var s = d.durationSeconds || 1;
        var dur = s < 60 ? (s + ' giây') : (Math.floor(s / 60) + ' phút ' + (s % 60) + ' giây');
        window.location.href = '/ended.html?code=' + encodeURIComponent(roomCode) + '&duration=' + encodeURIComponent(dur);
      })
      .catch(function () {
        window.location.href = keepOpen ? '/' : ('/ended.html?code=' + encodeURIComponent(roomCode));
      });
  }

  leaveRoomBtn.addEventListener('click', function () {
    if (isHost && hostLeaveModal && !roomBlockedFull) {
      hostLeaveModal.classList.remove('hidden');
      return;
    }
    performLeave(false, false);
  });

  // Nếu chủ phòng bấm nhầm logo về trang chủ -> hỏi xác minh trước khi rời
  var brandHomeLink = document.querySelector('header.masthead a.mark');
  if (brandHomeLink) {
    brandHomeLink.addEventListener('click', function (e) {
      if (isHost && hostLeaveModal && !roomBlockedFull) {
        e.preventDefault();
        hostLeaveModal.classList.remove('hidden');
      }
    });
  }

  if (hostStayBtn) hostStayBtn.addEventListener('click', function () { if (hostLeaveModal) hostLeaveModal.classList.add('hidden'); });
  if (hostTempLeaveBtn) hostTempLeaveBtn.addEventListener('click', function () {
    if (hostLeaveModal) hostLeaveModal.classList.add('hidden');
    performLeave(false, true);
  });
  if (hostCloseRoomBtn) hostCloseRoomBtn.addEventListener('click', function () {
    if (hostLeaveModal) hostLeaveModal.classList.add('hidden');
    performLeave(true, false);
  });
  if (hostLeaveModal) {
    hostLeaveModal.addEventListener('click', function (e) {
      if (e.target === hostLeaveModal) hostLeaveModal.classList.add('hidden');
    });
  }

  if (selfLangSelect) {
    selfLangSelect.addEventListener('change', function () {
      selfLangCode = selfLangSelect.value || 'vi';
      if (targetLangCode === selfLangCode) {
        targetLangCode = selfLangCode === 'vi' ? 'ja' : 'vi';
        if (targetLangSelect) targetLangSelect.value = targetLangCode;
      }
      syncLangLabels();
      sendSignal({ type: 'peer-lang', lang: selfLangCode });
      if (asrCtrl) asrCtrl.restartRecognition();
    });
  }
  if (targetLangSelect) {
    targetLangSelect.addEventListener('change', function () {
      targetLangCode = targetLangSelect.value || 'ja';
      syncLangLabels();
    });
  }

  window.addEventListener('beforeunload', function (e) {
    if (isHost && !allowUnload && !roomBlockedFull) {
      e.preventDefault();
      e.returnValue = 'Bạn đang là chủ phòng. Bạn có chắc muốn rời khỏi phòng họp này không?';
      return e.returnValue;
    }
    stopMic(); stopScreenShare(); stopCam(); rtcCtrl.stopDaily(); closeRtc(); planCtrl.stop();
    if (wsPingTimer) clearInterval(wsPingTimer);
    if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
    if (ws) try { ws.close(); } catch (_e) {}
  });
})();
