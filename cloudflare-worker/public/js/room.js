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

  var DEMO_PAIRS = [
    { vi: 'Hôm nay mình muốn bàn về lịch làm việc tuần sau.', jp: '今日は来週のスケジュールについて話したいです。', speaker: 'Bạn', latency: 1.3 },
    { vi: 'Vâng, bên tôi đã chuẩn bị sẵn tài liệu cuộc họp.', jp: 'はい、こちらで会議の資料を準備しておきました。', speaker: 'Đối phương', latency: 1.7 },
    { vi: 'Bên mình có thể gửi bản cập nhật trước thứ Sáu.', jp: '金曜日までに更新版を送ることができます。', speaker: 'Bạn', latency: 1.5 }
  ];

  var captionsWrap = document.querySelector('.captions-wrap');
  var captionsScroll = document.getElementById('captionsScroll');
  var captionsList = document.getElementById('captionsList');
  var scrollLatestBtn = document.getElementById('scrollLatestBtn');
  var showOrig = document.getElementById('showOrig');
  var copyCodeBtn = document.getElementById('copyCodeBtn');
  var copyLabel = document.getElementById('copyLabel');
  var copyLinkBtn = document.getElementById('copyLinkBtn');
  var copyLinkLabel = document.getElementById('copyLinkLabel');
  var partnerStatusText = document.getElementById('partnerStatusText');
  var participantBadge = document.getElementById('participantBadge');
  var latencyBadge = document.getElementById('latencyBadge');
  var latencyValue = document.getElementById('latencyValue');
  var liveBadge = document.getElementById('liveBadge');
  var liveText = document.getElementById('liveText');
  var mediaAlert = document.getElementById('mediaAlert');
  var leaveRoomBtn = document.getElementById('leaveRoomBtn');

  var micToggleBtn = document.getElementById('micToggleBtn');
  var micBtnText = document.getElementById('micBtnText');
  var micStateLabel = document.getElementById('micStateLabel');
  var selfSeat = document.getElementById('selfSeat');
  var selfWave = document.getElementById('selfWave');

  var camToggleBtn = document.getElementById('camToggleBtn');
  var camBtnText = document.getElementById('camBtnText');
  var screenShareBtn = document.getElementById('screenShareBtn');
  var screenBtnText = document.getElementById('screenBtnText');
  var localVideo = document.getElementById('localVideo');
  var selfPlaceholder = document.getElementById('selfPlaceholder');
  var dailyToggleBtn = document.getElementById('dailyToggleBtn');

  var ttsToggleBtn = document.getElementById('ttsToggleBtn');
  var ttsBtnText = document.getElementById('ttsBtnText');
  var neuralTtsBtn = document.getElementById('neuralTtsBtn');
  var neuralTtsText = document.getElementById('neuralTtsText');
  var dailyEnabled = false;
  var chatToggleBtn = document.getElementById('chatToggleBtn');
  var chatPanel = document.getElementById('chatPanel');
  var chatQuotaBadge = document.getElementById('chatQuotaBadge');
  var chatFocusBar = document.getElementById('chatFocusBar');
  var chatFocusText = document.getElementById('chatFocusText');
  var clearFocusBtn = document.getElementById('clearFocusBtn');
  var chatLog = document.getElementById('chatLog');
  var chatForm = document.getElementById('chatForm');
  var chatInput = document.getElementById('chatInput');
  var chatSendBtn = document.getElementById('chatSendBtn');
  var demoToggleBtn = document.getElementById('demoToggleBtn');
  var demoBtnText = document.getElementById('demoBtnText');
  var clearCaptionsBtn = document.getElementById('clearCaptionsBtn');
  var wsStatus = document.getElementById('wsStatus');
  var chunkCounter = document.getElementById('chunkCounter');

  var ttsEnabled = false;
  var spokenUtteranceIds = {};
  var focusedSentence = '';

  var quickSendForm = document.getElementById('quickSendForm');
  var quickTextInput = document.getElementById('quickTextInput');
  var quickSendBtn = document.getElementById('quickSendBtn');

  var demoIndex = 0;
  var demoEnabled = false;
  var demoTimer = null;
  var pendingTimeout = null;
  var autoScroll = true;

  var cloudAsrEnabled = false;
  var chunksSent = 0;
  var audioStream = null;
  var audioCtx = null;
  var analyser = null;
  var waveRaf = null;
  var mediaRecorder = null;
  var chunkInterval = null;
  var recognition = null;
  var activeUtteranceId = null;
  var lastInterimSentAt = 0;
  var videoStream = null;
  var screenStream = null;

  var ws = null;
  var wsReconnectTimer = null;
  var wsPingTimer = null;

  function sendSignal(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      msg.senderId = clientId;
      try { ws.send(JSON.stringify(msg)); } catch (e) {}
    }
  }

  var rtcCtrl = window.createRoomRtcController({
    roomCode: roomCode,
    clientId: clientId,
    roomHeaders: roomHeaders,
    sendSignal: sendSignal,
    getLocalStreams: function () { return { videoStream: screenStream || videoStream, audioStream: audioStream }; },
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
  var roomGlossaryMap = {};
  var roomGlossaryNames = {};
  var roomGlossarySelect = document.getElementById('roomGlossarySelect');
  var hostLockBtn = document.getElementById('hostLockBtn');
  var hostMuteBtn = document.getElementById('hostMuteBtn');
  var hostKickBtn = document.getElementById('hostKickBtn');

  if (roomGlossarySelect) {
    fetch('/api/me/glossaries')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.glossaries) || !d.glossaries.length) return;
        roomGlossarySelect.classList.remove('hidden');
        d.glossaries.forEach(function (g) {
          roomGlossaryMap[g.id] = g.content;
          roomGlossaryNames[g.id] = g.name;
          var opt = document.createElement('option');
          opt.value = g.id;
          opt.textContent = '📚 ' + g.name;
          roomGlossarySelect.appendChild(opt);
        });
      })
      .catch(function () {});
  }

  function quickSaveToGlossary(origText, transText) {
    var pair = prompt('Lưu cặp thuật ngữ vào Glossary (định dạng: gốc = bản dịch):', (origText || '').trim() + ' = ' + (transText || '').trim());
    if (!pair || pair.indexOf('=') === -1) return;
    var selectedId = roomGlossarySelect && roomGlossarySelect.value ? roomGlossarySelect.value : '';
    var targetName = (selectedId && roomGlossaryNames[selectedId]) ? roomGlossaryNames[selectedId] : ('Phòng ' + roomCode);
    var prevContent = (selectedId && roomGlossaryMap[selectedId]) ? roomGlossaryMap[selectedId] : '';
    var merged = prevContent ? (prevContent.trim() + '\n' + pair.trim()) : pair.trim();
    var isRemoteGloss = selectedId && selectedId.indexOf('local-') !== 0;
    var payload = { name: targetName, content: merged };
    if (isRemoteGloss) payload.id = selectedId;
    fetch('/api/me/glossaries', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
      .then(function (res) {
        if (!res.ok) {
          // Chưa đăng nhập -> vẫn lưu tạm vào bộ Glossary cục bộ trong phiên họp này
          var localId = selectedId || ('local-' + roomCode);
          roomGlossaryMap[localId] = merged;
          roomGlossaryNames[localId] = targetName;
          if (roomGlossarySelect) {
            roomGlossarySelect.classList.remove('hidden');
            if (!roomGlossarySelect.querySelector('option[value="' + localId + '"]')) {
              var opt = document.createElement('option');
              opt.value = localId;
              opt.textContent = '📚 ' + targetName + ' (phiên này)';
              roomGlossarySelect.appendChild(opt);
            }
            roomGlossarySelect.value = localId;
          }
          showAlert('Đã thêm vào Glossary tạm của phòng này! (Đăng nhập tài khoản để lưu vĩnh viễn vào Thư viện Glossary).');
          return;
        }
        if (res.data && Array.isArray(res.data.glossaries) && roomGlossarySelect) {
          roomGlossarySelect.classList.remove('hidden');
          var latest = res.data.glossaries[0];
          if (latest) {
            roomGlossaryMap[latest.id] = latest.content;
            roomGlossaryNames[latest.id] = latest.name;
            if (!roomGlossarySelect.querySelector('option[value="' + latest.id + '"]')) {
              var opt2 = document.createElement('option');
              opt2.value = latest.id;
              opt2.textContent = '📚 ' + latest.name;
              roomGlossarySelect.appendChild(opt2);
            }
            roomGlossarySelect.value = latest.id;
          }
        }
      })
      .catch(function () {});
  }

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
          if (hostLockBtn) hostLockBtn.textContent = roomLocked ? '🔓 Mở khóa phòng' : '🔒 Khóa phòng';
          showAlert(roomLocked ? '🔒 Đã khóa phòng họp (không nhận thêm khách mới).' : '🔓 Đã mở khóa phòng họp.');
        } else if (action === 'mute-all') {
          showAlert('🔇 Đã gửi lệnh tắt micro tất cả thành viên trong phòng.');
        } else if (action === 'kick') {
          showAlert('🚪 Đã mời thành viên rời khỏi phòng và thu hồi token truy cập cũ.');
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
    if (typeof count === 'number' && !isNaN(count)) {
      lastParticipantCount = Math.max(1, count);
    }
    var n = lastParticipantCount;
    if (participantBadge) {
      participantBadge.textContent = '● ' + n + '/' + maxParticipants;
      participantBadge.classList.toggle('ok', n >= 2);
    }
    if (partnerStatusText) {
      if (n >= 3) {
        partnerStatusText.textContent = '👥 Phòng nhóm ' + n + '/' + maxParticipants + ' người · Phụ đề đa ngôn ngữ đồng bộ tất cả thành viên';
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
    if (ws) { try { ws.close(); } catch (e) {} }
  }

  function loadTranscript() {
    if (!roomToken) return;
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/transcript', { headers: roomHeaders() })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && Array.isArray(data.entries)) {
          data.entries.forEach(function (entry) {
            spokenUtteranceIds[entry.utteranceId] = true;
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
      cloudAsrEnabled = !!data.cloudAsrEnabled;
      if (typeof data.maxParticipants === 'number') {
        maxParticipants = data.maxParticipants;
      }
      if (roomToken && typeof data.isHost === 'boolean') {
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
        showAlert('🔒 Phòng này đã được chủ phòng khóa, không nhận thêm thành viên.');
      } else if (data.hasPassword && !roomToken) {
        openJoinGate(true);
      } else {
        ensurePublicRoomTokenAndConnect();
      }
      if (typeof data.locked === 'boolean') {
        roomLocked = data.locked;
        if (hostLockBtn) hostLockBtn.textContent = roomLocked ? '🔓 Mở khóa phòng' : '🔒 Khóa phòng';
      }
      if (typeof data.participants === 'number') {
        updatePresence(data.participants, data.maxParticipants);
      }
      if (chatQuotaBadge && typeof data.remainingChatTurns === 'number') {
        chatQuotaBadge.textContent = 'Còn ' + data.remainingChatTurns + ' lượt';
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
    } catch (e) {}
  }

  function syncNeuralBtn() {
    var on = Boolean(window.jpvnTts && window.jpvnTts.isNeural());
    if (neuralTtsBtn) {
      neuralTtsBtn.classList.toggle('active', on);
      neuralTtsBtn.setAttribute('aria-pressed', String(on));
    }
    if (neuralTtsText) neuralTtsText.textContent = on ? '✨ Giọng AI TTS: Bật' : '✨ Giọng AI TTS: Tắt';
  }
  syncNeuralBtn();
  if (neuralTtsBtn && window.jpvnTts) {
    neuralTtsBtn.addEventListener('click', function () {
      window.jpvnTts.setNeural(!window.jpvnTts.isNeural());
      syncNeuralBtn();
      showAlert(window.jpvnTts.isNeural()
        ? '✨ Đã ưu tiên giọng đọc AI tự nhiên (tự dự phòng sang giọng trình duyệt nếu server chưa có khóa OpenAI TTS).'
        : '🔊 Đã chuyển về giọng đọc trình duyệt.');
    });
  }

  if (ttsToggleBtn) {
    ttsToggleBtn.addEventListener('click', function () {
      ttsEnabled = !ttsEnabled;
      ttsToggleBtn.classList.toggle('active', ttsEnabled);
      ttsToggleBtn.setAttribute('aria-pressed', String(ttsEnabled));
      if (ttsBtnText) ttsBtnText.textContent = ttsEnabled ? '🔊 TTS: Bật' : '🔊 TTS';
      if (!ttsEnabled) {
        if (window.jpvnTts) window.jpvnTts.stop();
        else if (window.speechSynthesis) window.speechSynthesis.cancel();
      }
    });
  }

  // F08: Trợ lý giải thích song ngữ
  if (chatToggleBtn && chatPanel) {
    chatToggleBtn.addEventListener('click', function () {
      var open = chatPanel.classList.toggle('hidden') === false;
      chatToggleBtn.classList.toggle('active', open);
      if (open && chatInput) chatInput.focus();
    });
  }

  function setChatFocus(sentence) {
    focusedSentence = sentence || '';
    if (!chatFocusBar || !chatFocusText) return;
    if (focusedSentence) {
      chatFocusText.textContent = focusedSentence;
      chatFocusBar.classList.remove('hidden');
      if (chatPanel && chatPanel.classList.contains('hidden')) {
        chatPanel.classList.remove('hidden');
        if (chatToggleBtn) chatToggleBtn.classList.add('active');
      }
    } else {
      chatFocusBar.classList.add('hidden');
    }
  }

  if (clearFocusBtn) clearFocusBtn.addEventListener('click', function () { setChatFocus(''); });

  if (chatForm && chatInput && chatLog) {
    chatForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var q = chatInput.value.trim();
      if (!q) return;
      chatInput.value = '';
      var empty = chatLog.querySelector('.cap-empty');
      if (empty) empty.remove();
      var userDiv = document.createElement('div');
      userDiv.className = 'chat-msg user';
      userDiv.textContent = q;
      chatLog.appendChild(userDiv);
      chatLog.scrollTop = chatLog.scrollHeight;
      if (chatSendBtn) chatSendBtn.disabled = true;

      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/chat', {
        method: 'POST',
        headers: roomHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ question: q, focusSentence: focusedSentence })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (resp) {
          var res = resp.data || {};
          if (chatQuotaBadge && typeof res.remainingTurns === 'number') {
            chatQuotaBadge.textContent = 'Còn ' + res.remainingTurns + ' lượt';
          }
          var botDiv = document.createElement('div');
          botDiv.className = 'chat-msg bot';
          if (!resp.ok && !res.answerVi) {
            botDiv.textContent = res.error || 'Không thể hỏi trợ lý lúc này.';
            chatLog.appendChild(botDiv);
            chatLog.scrollTop = chatLog.scrollHeight;
            return;
          }
          var viEl = document.createElement('div');
          viEl.textContent = res.answerVi || res.error || '';
          var jaEl = document.createElement('div');
          jaEl.className = 'jp-reply';
          jaEl.textContent = res.answerJa || '';
          botDiv.appendChild(viEl);
          if (res.answerJa) botDiv.appendChild(jaEl);
          chatLog.appendChild(botDiv);
          chatLog.scrollTop = chatLog.scrollHeight;
        })
        .catch(function () { showAlert('Không thể kết nối trợ lý song ngữ.'); })
        .finally(function () { if (chatSendBtn) chatSendBtn.disabled = false; });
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
          try { ws.send('ping'); } catch (e) {}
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
          if (hostLockBtn) hostLockBtn.textContent = roomLocked ? '🔓 Mở khóa phòng' : '🔒 Khóa phòng';
          showAlert(roomLocked ? '🔒 Chủ phòng đã khóa phòng (không nhận thêm người mới).' : '🔓 Chủ phòng đã mở khóa phòng.');
          return;
        }
        if (payload.type === 'host-mute' && !isHost) {
          stopMic();
          showAlert('🔇 Chủ phòng đã tắt micro của bạn.');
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
      } catch (e) {}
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

  // F16: Biên bản cuộc họp AI (Tóm tắt + Quyết định + Action Items)
  var summaryAiBtn = document.getElementById('summaryAiBtn');
  var summaryModal = document.getElementById('summaryModal');
  var summaryModalTitle = document.getElementById('summaryModalTitle');
  var summaryModalMeta = document.getElementById('summaryModalMeta');
  var summaryContent = document.getElementById('summaryContent');
  var closeSummaryModalBtn = document.getElementById('closeSummaryModalBtn');
  var downloadSummaryMdBtn = document.getElementById('downloadSummaryMdBtn');
  var exportSummaryPdfBtn = document.getElementById('exportSummaryPdfBtn');
  var copySummaryBtn = document.getElementById('copySummaryBtn');
  var regenSummaryBtn = document.getElementById('regenSummaryBtn');
  var lastSummaryMd = '';

  function setSummaryActionsEnabled(enabled) {
    if (downloadSummaryMdBtn) downloadSummaryMdBtn.disabled = !enabled;
    if (exportSummaryPdfBtn) exportSummaryPdfBtn.disabled = !enabled;
    if (copySummaryBtn) copySummaryBtn.disabled = !enabled;
  }

  function renderSummaryData(d) {
    lastSummaryMd = (d && d.markdown) || '';
    setSummaryActionsEnabled(!!lastSummaryMd);
    if (summaryModalTitle) summaryModalTitle.textContent = '✨ ' + ((d && d.title) || ('Biên bản phòng ' + roomCode));
    if (summaryModalMeta) summaryModalMeta.textContent = 'Nguồn AI: ' + ((d && d.provider) || 'ai') + ' · Đã lưu vào lịch sử tài khoản nếu bạn đã đăng nhập.';
    if (!summaryContent) return;
    var html = '<div style="padding:12px;border-radius:10px;background:var(--ink);border:1px solid var(--line);white-space:pre-line;font-size:14px">' +
      '<strong style="color:var(--amber);display:block;margin-bottom:6px">1. Tóm tắt nội dung</strong>' +
      escapeHtml((d && d.summaryVi) || 'Chưa có nội dung.') + '</div>';
    if (d && Array.isArray(d.decisions) && d.decisions.length) {
      html += '<div style="padding:12px;border-radius:10px;background:var(--ink);border:1px solid var(--line);font-size:14px">' +
        '<strong style="color:var(--ok);display:block;margin-bottom:6px">2. Quyết định đã thống nhất</strong><ul style="margin:0;padding-left:18px">' +
        d.decisions.map(function (x) { return '<li>' + escapeHtml(x) + '</li>'; }).join('') + '</ul></div>';
    }
    if (d && Array.isArray(d.actionItems) && d.actionItems.length) {
      html += '<div style="padding:12px;border-radius:10px;background:var(--ink);border:1px solid var(--line);font-size:14px">' +
        '<strong style="color:#93c5fd;display:block;margin-bottom:6px">3. Việc cần làm (Action Items)</strong>' +
        d.actionItems.map(function (a) {
          return '<div style="padding:6px 0;border-bottom:1px dashed var(--line)">• <strong>' + escapeHtml(a.task) + '</strong> — <span>' + escapeHtml(a.owner || 'Chưa rõ') + '</span> <small style="color:var(--paper-3)">(' + escapeHtml(a.deadline || 'Chưa nêu') + ')</small></div>';
        }).join('') + '</div>';
    }
    summaryContent.innerHTML = html;
  }

  function requestMeetingSummary() {
    lastSummaryMd = '';
    setSummaryActionsEnabled(false);
    if (summaryModal) summaryModal.classList.remove('hidden');
    if (summaryContent) summaryContent.innerHTML = '<div class="cap-empty" style="padding:24px">⏳ AI đang đọc bản ghi hội thoại và lập biên bản…</div>';
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/summary', {
      method: 'POST',
      headers: roomHeaders({ 'content-type': 'application/json' })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok) {
          if (summaryContent) summaryContent.innerHTML = '<div class="alert">' + escapeHtml((res.data && res.data.error) || 'Không thể tạo biên bản lúc này.') + '</div>';
          return;
        }
        renderSummaryData(res.data);
      })
      .catch(function () {
        if (summaryContent) summaryContent.innerHTML = '<div class="alert">Lỗi kết nối máy chủ khi tạo biên bản AI.</div>';
      });
  }

  if (summaryAiBtn) summaryAiBtn.addEventListener('click', requestMeetingSummary);
  if (regenSummaryBtn) regenSummaryBtn.addEventListener('click', requestMeetingSummary);
  if (closeSummaryModalBtn) closeSummaryModalBtn.addEventListener('click', function () { if (summaryModal) summaryModal.classList.add('hidden'); });
  if (summaryModal) summaryModal.addEventListener('click', function (e) { if (e.target === summaryModal) summaryModal.classList.add('hidden'); });
  if (downloadSummaryMdBtn) {
    downloadSummaryMdBtn.addEventListener('click', function () {
      if (!lastSummaryMd) return;
      var blob = new Blob([lastSummaryMd], { type: 'text/markdown;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'bien-ban-' + roomCode + '.md';
      a.click();
    });
  }
  if (exportSummaryPdfBtn) {
    exportSummaryPdfBtn.addEventListener('click', function () {
      if (!lastSummaryMd || typeof window.exportSummaryToPdf !== 'function') return;
      window.exportSummaryToPdf('Biên bản phòng ' + roomCode, lastSummaryMd, 'Phòng ' + roomCode);
    });
  }
  if (copySummaryBtn) {
    copySummaryBtn.addEventListener('click', function () {
      if (!lastSummaryMd || !navigator.clipboard) return;
      navigator.clipboard.writeText(lastSummaryMd).then(function () {
        copySummaryBtn.textContent = 'Đã sao chép ✓';
        setTimeout(function () { copySummaryBtn.textContent = 'Sao chép biên bản'; }, 1800);
      });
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
      try { ws.onclose = null; ws.close(1000, 'leave'); } catch (e) {}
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

  function applyShowOrig() {
    captionsWrap.classList.toggle('hide-orig', !showOrig.checked);
  }
  showOrig.addEventListener('change', applyShowOrig);
  applyShowOrig();

  captionsScroll.addEventListener('scroll', function () {
    var nearBottom = captionsScroll.scrollHeight - captionsScroll.scrollTop - captionsScroll.clientHeight < 36;
    autoScroll = nearBottom;
    scrollLatestBtn.classList.toggle('hidden', autoScroll);
  });
  scrollLatestBtn.addEventListener('click', function () {
    autoScroll = true;
    captionsScroll.scrollTop = captionsScroll.scrollHeight;
    scrollLatestBtn.classList.add('hidden');
  });

  function renderSubtitleEvent(ev) {
    if (!ev) return;
    var empty = captionsList.querySelector('.cap-empty');
    if (empty) empty.remove();

    var safeUttId = ev.utteranceId ? String(ev.utteranceId) : '';
    var escapedId = (safeUttId && window.CSS && CSS.escape) ? CSS.escape(safeUttId) : safeUttId.replace(/["\\]/g, '\\$&');
    var row = safeUttId ? captionsList.querySelector('.cap-row[data-utterance-id="' + escapedId + '"]') : null;
    if (!row) {
      row = document.createElement('div');
      if (ev.utteranceId) row.setAttribute('data-utterance-id', ev.utteranceId);
      captionsList.appendChild(row);
    }

    row.className = 'cap-row' + (ev.provisional ? ' provisional' : '');
    var isRemoteSpeaker = Boolean(ev.senderId && ev.senderId !== clientId);
    var displayTargetLang = ev.targetLang || 'ja';
    var displayTranslated = ev.translatedText || '';
    if (ev.translations && typeof ev.translations === 'object') {
      if (isRemoteSpeaker && ev.sourceLang !== selfLangCode && ev.translations[selfLangCode]) {
        displayTargetLang = selfLangCode;
        displayTranslated = ev.translations[selfLangCode];
      } else if (ev.translations[targetLangCode]) {
        displayTargetLang = targetLangCode;
        displayTranslated = ev.translations[targetLangCode];
      }
    }
    var origIsJp = ev.sourceLang === 'ja';
    var transIsJp = displayTargetLang === 'ja';
    var timeLabel = ev.time || nowTime();
    var latSec = ev.latencyMs ? (ev.latencyMs / 1000) : null;
    if (latSec !== null) updateLatency(latSec);

    var speakerLabel = ev.senderId
      ? (ev.senderId === clientId ? (displayName || 'Bạn') : (ev.speaker || partnerDisplayName || 'Đối phương'))
      : (ev.speaker || 'Bạn');

    var origCell = document.createElement('div');
    origCell.className = 'cap-cell cap-orig-col';
    origCell.innerHTML =
      '<div class="cap-meta"><span>' + escapeHtml(speakerLabel) + '</span><span>·</span><span>' + escapeHtml(timeLabel) + '</span>' +
      (ev.provisional ? '<span class="cap-badge-prov">· Bản tạm thời</span>' : '') + '</div>' +
      '<div class="cap-text' + (origIsJp ? ' jp' : '') + '"></div>';
    origCell.querySelector('.cap-text').textContent = ev.originalText || '';

    var transCell = document.createElement('div');
    transCell.className = 'cap-cell';
    var multiLangCount = (ev.translations && typeof ev.translations === 'object') ? Object.keys(ev.translations).length : 0;
    var langTag = multiLangCount > 1 ? (' · ' + ((LANG_INFO[displayTargetLang] && LANG_INFO[displayTargetLang].label) || displayTargetLang.toUpperCase())) : '';
    var metaRight = ev.provisional ? 'Đang dịch…' : ('Đã chốt' + langTag + (latSec !== null ? ' · ' + latSec.toFixed(1).replace('.', ',') + ' s' : ''));
    transCell.innerHTML =
      '<div class="cap-meta" style="display:flex;justify-content:space-between;align-items:center;gap:6px"><span>' + escapeHtml(metaRight) + '</span>' +
      (!ev.provisional ? '<button type="button" class="cap-gloss-btn" style="background:none;border:1px solid var(--line);color:var(--amber-2);border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer" title="Lưu nhanh cụm từ vào Thư viện Glossary">📚 +Glossary</button>' : '') +
      '</div>' +
      '<div class="cap-text' + (transIsJp ? ' jp' : '') + '"></div>';
    transCell.querySelector('.cap-text').textContent = displayTranslated;
    var glossBtn = transCell.querySelector('.cap-gloss-btn');
    if (glossBtn) {
      glossBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        quickSaveToGlossary(ev.originalText || '', displayTranslated);
      });
    }

    row.innerHTML = '';
    row.appendChild(origCell);
    row.appendChild(transCell);
    row.title = 'Bấm để hỏi trợ lý song ngữ về câu này (F08)';
    row.onclick = function () { setChatFocus(ev.originalText || ''); };
    if (autoScroll) captionsScroll.scrollTop = captionsScroll.scrollHeight;

    if (!ev.provisional && ev.utteranceId && !spokenUtteranceIds[ev.utteranceId]) {
      spokenUtteranceIds[ev.utteranceId] = true;
      speakTranslation(displayTranslated, displayTargetLang);
    }
  }

  function sendUtterance(text, provisional, utteranceId) {
    if (!text || !text.trim()) return Promise.resolve();
    return fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/utterance', {
      method: 'POST',
      headers: roomHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        text: text.trim(),
        speaker: displayName || 'Bạn',
        senderId: clientId,
        langHint: selfLangCode,
        targetLang: targetLangCode,
        tone: toneSelect ? toneSelect.value : 'polite',
        glossary: (roomGlossarySelect && roomGlossarySelect.value) ? (roomGlossaryMap[roomGlossarySelect.value] || '') : '',
        provisional: !!provisional,
        utteranceId: utteranceId || genId()
      })
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (data) {
          if (!r.ok && data && data.error) {
            showAlert(data.error);
            if (r.status === 403 && data.expired) {
              planCtrl.markExpired();
            }
            return null;
          }
          return data;
        });
      })
      .then(function (ev) { if (ev && ev.utteranceId) renderSubtitleEvent(ev); })
      .catch(function () {});
  }

  quickSendForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = quickTextInput.value.trim();
    if (!text) return;
    quickTextInput.value = '';
    quickSendBtn.disabled = true;
    sendUtterance(text, false, genId()).finally(function () {
      quickSendBtn.disabled = false;
      quickTextInput.focus();
    });
  });

  if (selfLangSelect) {
    selfLangSelect.addEventListener('change', function () {
      selfLangCode = selfLangSelect.value || 'vi';
      if (targetLangCode === selfLangCode) {
        targetLangCode = selfLangCode === 'vi' ? 'ja' : 'vi';
        if (targetLangSelect) targetLangSelect.value = targetLangCode;
      }
      syncLangLabels();
      sendSignal({ type: 'peer-lang', lang: selfLangCode });
      if (recognition) {
        var old = recognition;
        recognition = null;
        try { old.stop(); } catch (e) {}
        setTimeout(function () { if (audioStream) startBrowserSpeechRecognition(); }, 250);
      }
    });
  }
  if (targetLangSelect) {
    targetLangSelect.addEventListener('change', function () {
      targetLangCode = targetLangSelect.value || 'ja';
      syncLangLabels();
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
      provisional: true, latencyMs: 900, time: nowTime()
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

  demoToggleBtn.addEventListener('click', function () {
    demoEnabled = !demoEnabled;
    demoToggleBtn.classList.toggle('active', demoEnabled);
    demoBtnText.textContent = demoEnabled ? 'Phụ đề mẫu: Bật' : 'Phụ đề mẫu: Tắt';
    if (demoEnabled) {
      stepDemo();
      demoTimer = setInterval(stepDemo, 4200);
    } else {
      if (demoTimer) clearInterval(demoTimer);
      if (pendingTimeout) clearTimeout(pendingTimeout);
    }
  });

  clearCaptionsBtn.addEventListener('click', function () {
    captionsList.innerHTML = '<div class="cap-empty">Đã xóa phụ đề.</div>';
  });

  function startChunkRecording(stream) {
    if (typeof MediaRecorder === 'undefined') return;
    var mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    var VAD_THRESHOLD = 0.025;
    var SILENCE_COMMIT_MS = 750;
    var MIN_SLICE_MS = 900;
    var MAX_SLICE_MS = 6500;
    var speechDetected = false;
    var lastSpeechAt = 0;
    var sliceStartedAt = 0;
    var discardNextStop = false;

    function measureRms() {
      if (!analyser) return 0.05;
      var buf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteTimeDomainData(buf);
      var sum = 0;
      for (var i = 0; i < buf.length; i++) {
        var v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      return Math.sqrt(sum / buf.length);
    }

    function recordOneSlice() {
      if (!audioStream) return;
      try { mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); } catch (e) { return; }
      var parts = [];
      speechDetected = !analyser;
      sliceStartedAt = Date.now();
      lastSpeechAt = sliceStartedAt;
      discardNextStop = false;
      mediaRecorder.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) parts.push(ev.data); };
      mediaRecorder.onstop = function () {
        if (discardNextStop || !parts.length) return;
        var blob = new Blob(parts, { type: mime || 'audio/webm' });
        if (blob.size < 1024) return;
        var form = new FormData();
        form.append('audio', blob, 'chunk-' + Date.now() + '.webm');
        form.append('speaker', displayName || 'Bạn');
        form.append('senderId', clientId);
        form.append('langHint', selfLangCode);
        form.append('targetLang', targetLangCode);
        form.append('tone', toneSelect ? toneSelect.value : 'polite');
        form.append('glossary', (roomGlossarySelect && roomGlossarySelect.value) ? (roomGlossaryMap[roomGlossarySelect.value] || '') : '');
        form.append('utteranceId', genId());
        fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/audio', { method: 'POST', headers: roomHeaders(), body: form })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            chunksSent++;
            chunkCounter.textContent = 'Đoạn audio: ' + chunksSent;
            if (data && data.fallbackToBrowserAsr) {
              cloudAsrEnabled = false;
              if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
              if (mediaRecorder && mediaRecorder.state === 'recording') try { mediaRecorder.stop(); } catch (e) {}
              mediaRecorder = null;
              if (audioStream && !recognition) startBrowserSpeechRecognition();
            }
          })
          .catch(function () {});
      };
      mediaRecorder.start();
    }
    recordOneSlice();
    chunkInterval = setInterval(function () {
      if (!audioStream || !mediaRecorder || mediaRecorder.state !== 'recording') return;
      var now = Date.now();
      var elapsed = now - sliceStartedAt;
      var rms = measureRms();
      if (rms > VAD_THRESHOLD) {
        speechDetected = true;
        lastSpeechAt = now;
        if (micStateLabel) micStateLabel.textContent = 'Whisper VAD · đang nói…';
      } else if (micStateLabel) {
        micStateLabel.textContent = 'Whisper VAD · đang nghe';
      }
      var shouldCommit = speechDetected && (
        (elapsed >= MIN_SLICE_MS && (now - lastSpeechAt) >= SILENCE_COMMIT_MS) ||
        elapsed >= MAX_SLICE_MS
      );
      var silentTimeout = !speechDetected && elapsed >= MAX_SLICE_MS;
      if (shouldCommit || silentTimeout) {
        discardNextStop = silentTimeout;
        try { mediaRecorder.stop(); } catch (e) {}
        if (audioStream) recordOneSlice();
      }
    }, 120);
  }

  function startBrowserSpeechRecognition() {
    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || cloudAsrEnabled || recognition) return;
    try {
      recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = (LANG_INFO[selfLangCode] || LANG_INFO.vi).speech;
      recognition.onstart = function () { micStateLabel.textContent = 'Đang nghe (' + recognition.lang + ')'; };
      recognition.onresult = function (event) {
        var interim = '';
        var finalText = '';
        for (var i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
          else interim += event.results[i][0].transcript;
        }
        if (interim.trim()) {
          if (!activeUtteranceId) activeUtteranceId = genId();
          renderSubtitleEvent({
            utteranceId: activeUtteranceId, speaker: 'Bạn',
            sourceLang: selfLangCode, targetLang: targetLangCode,
            originalText: interim.trim(), translatedText: 'Đang dịch…', provisional: true, time: nowTime()
          });
          if (Date.now() - lastInterimSentAt > 800) {
            lastInterimSentAt = Date.now();
            sendUtterance(interim, true, activeUtteranceId);
          }
        }
        if (finalText.trim()) {
          var id = activeUtteranceId || genId();
          activeUtteranceId = null;
          sendUtterance(finalText, false, id);
        }
      };
      recognition.onend = function () {
        if (audioStream && recognition) {
          var cur = recognition;
          setTimeout(function () { if (audioStream && recognition === cur) try { cur.start(); } catch (e) {} }, 250);
        }
      };
      recognition.start();
    } catch (e) { recognition = null; }
  }

  function setWaveHeights(level) {
    var bars = selfWave.querySelectorAll('span');
    var w = [0.45, 0.75, 1.0, 0.85, 1.0, 0.7, 0.4];
    for (var i = 0; i < bars.length; i++) {
      bars[i].style.height = (level > 0.02 ? Math.max(4, Math.min(18, Math.round(4 + level * 22 * w[i]))) : 4) + 'px';
    }
  }

  function animateWave() {
    if (!analyser) return;
    var data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(data);
    var sum = 0;
    for (var i = 0; i < data.length; i++) { var v = (data[i] - 128) / 128; sum += v * v; }
    var rms = Math.sqrt(sum / data.length);
    setWaveHeights(rms * 3.5);
    selfSeat.classList.toggle('speaking', rms > 0.035);
    waveRaf = requestAnimationFrame(animateWave);
  }

  function stopMic() {
    if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
    if (mediaRecorder && mediaRecorder.state === 'recording') try { mediaRecorder.stop(); } catch (e) {}
    mediaRecorder = null;
    if (recognition) { var r = recognition; recognition = null; try { r.stop(); } catch (e) {} }
    if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = null; }
    if (audioCtx) { audioCtx.close().catch(function () {}); audioCtx = null; analyser = null; }
    if (audioStream) { audioStream.getTracks().forEach(function (t) { t.stop(); }); audioStream = null; }
    setWaveHeights(0);
    selfSeat.classList.remove('speaking');
    liveBadge.classList.remove('is-live');
    liveText.textContent = 'Chờ bật micro';
    micToggleBtn.classList.remove('live-on');
    micBtnText.textContent = 'Micro';
    micStateLabel.textContent = 'Micro đang tắt';
  }

  micToggleBtn.addEventListener('click', function () {
    clearAlert();
    if (audioStream) { stopMic(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showAlert('Trình duyệt không hỗ trợ truy cập micro (hãy mở bằng HTTPS hoặc localhost).');
      return;
    }
    var savedMic = localStorage.getItem('jpvn.micDeviceId') || '';
    navigator.mediaDevices.getUserMedia({ audio: savedMic ? { deviceId: { ideal: savedMic } } : true })
      .then(function (stream) {
        audioStream = stream;
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          var src = audioCtx.createMediaStreamSource(stream);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          animateWave();
        }
        if (cloudAsrEnabled) {
          startChunkRecording(stream);
          if (micStateLabel) micStateLabel.textContent = 'Whisper VAD · đang nghe';
        } else {
          startBrowserSpeechRecognition();
        }
        startOfferNegotiation();
        liveBadge.classList.add('is-live');
        liveText.textContent = 'Đang thu âm';
        micToggleBtn.classList.add('live-on');
        micBtnText.textContent = 'Tắt mic';
      })
      .catch(function () { showAlert('Không thể mở micro. Hãy kiểm tra quyền micro của trình duyệt.'); });
  });

  function stopCam() {
    if (videoStream) { videoStream.getTracks().forEach(function (t) { t.stop(); }); videoStream = null; }
    if (!screenStream) {
      localVideo.srcObject = null;
      localVideo.classList.add('hidden');
      selfPlaceholder.classList.remove('hidden');
      if (rtcCtrl && rtcCtrl.clearVideoTrack) rtcCtrl.clearVideoTrack();
    }
    camToggleBtn.classList.remove('live-on');
    camBtnText.textContent = 'Camera';
  }

  camToggleBtn.addEventListener('click', function () {
    clearAlert();
    if (videoStream) { stopCam(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showAlert('Trình duyệt không hỗ trợ truy cập camera (hãy mở bằng HTTPS hoặc localhost).');
      return;
    }
    if (screenStream) stopScreenShare();
    var savedCam = localStorage.getItem('jpvn.camDeviceId') || '';
    navigator.mediaDevices.getUserMedia({ video: savedCam ? { deviceId: { ideal: savedCam } } : true })
      .then(function (stream) {
        videoStream = stream;
        localVideo.srcObject = stream;
        localVideo.classList.remove('hidden');
        selfPlaceholder.classList.add('hidden');
        camToggleBtn.classList.add('live-on');
        camBtnText.textContent = 'Tắt cam';
        startOfferNegotiation();
      })
      .catch(function () { showAlert('Không thể mở camera.'); });
  });

  function stopScreenShare() {
    if (screenStream) {
      screenStream.getTracks().forEach(function (t) { try { t.onended = null; t.stop(); } catch (e) {} });
      screenStream = null;
    }
    if (screenShareBtn) {
      screenShareBtn.classList.remove('live-on');
      screenShareBtn.setAttribute('aria-pressed', 'false');
    }
    if (screenBtnText) screenBtnText.textContent = 'Chia sẻ';
    if (videoStream) {
      localVideo.srcObject = videoStream;
      localVideo.classList.remove('hidden');
      selfPlaceholder.classList.add('hidden');
    } else {
      localVideo.srcObject = null;
      localVideo.classList.add('hidden');
      selfPlaceholder.classList.remove('hidden');
      if (rtcCtrl && rtcCtrl.clearVideoTrack) rtcCtrl.clearVideoTrack();
    }
    startOfferNegotiation();
  }

  if (screenShareBtn) {
    screenShareBtn.addEventListener('click', function () {
      clearAlert();
      if (screenStream) { stopScreenShare(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        showAlert('Trình duyệt hiện tại không hỗ trợ chia sẻ màn hình (hãy dùng Chrome/Edge trên máy tính).');
        return;
      }
      navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        .then(function (stream) {
          screenStream = stream;
          localVideo.srcObject = stream;
          localVideo.classList.remove('hidden');
          selfPlaceholder.classList.add('hidden');
          screenShareBtn.classList.add('live-on');
          screenShareBtn.setAttribute('aria-pressed', 'true');
          if (screenBtnText) screenBtnText.textContent = 'Dừng chia sẻ';
          var vTrack = stream.getVideoTracks()[0];
          if (vTrack) {
            vTrack.onended = function () { stopScreenShare(); };
          }
          startOfferNegotiation();
        })
        .catch(function (err) {
          if (err && err.name !== 'NotAllowedError') {
            showAlert('Không thể bắt đầu chia sẻ màn hình.');
          }
        });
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
    if (ws) try { ws.close(); } catch (e) {}
  });
})();
