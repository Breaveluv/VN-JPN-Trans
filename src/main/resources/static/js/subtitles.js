  // JP-VN Translate · F01 (micro chunk 3.5s) + F02 (ASR) + F03 (JA<->VI) + F04 (WebSocket STOMP realtime)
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
  if (selfLangSelect) {
    selfLangSelect.value = selfLangCode;
    selfLangSelect.addEventListener('change', function () {
      selfLangCode = selfLangSelect.value || 'vi';
      selfIsJp = selfLangCode === 'ja';
      if (targetLangCode === selfLangCode) {
        targetLangCode = selfLangCode === 'vi' ? 'ja' : 'vi';
        if (targetLangSelect) targetLangSelect.value = targetLangCode;
      }
      if (recognition) {
        var oldRec = recognition;
        recognition = null;
        try { oldRec.stop(); } catch (e) {}
        setTimeout(function () { if (audioStream) startBrowserSpeechRecognition(); }, 250);
      }
    });
  }
  if (targetLangSelect) {
    targetLangSelect.value = targetLangCode;
    targetLangSelect.addEventListener('change', function () {
      targetLangCode = targetLangSelect.value || 'ja';
    });
  }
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

  var PLANS = {
    free: { name: 'Free', maxMinutes: 15 },
    pro: { name: 'Pro', maxMinutes: 60 },
    business: { name: 'Business', maxMinutes: 240 }
  };
  var roomPlan = (roomRoot.getAttribute('data-plan') || 'free').toLowerCase();
  if (!PLANS[roomPlan]) roomPlan = 'free';
  var roomCreatedAt = Number(roomRoot.getAttribute('data-created-at')) || Date.now();
  var roomDurationMinutes = Number(roomRoot.getAttribute('data-duration-limit')) || PLANS[roomPlan].maxMinutes;
  var meetingTimerBadge = document.getElementById('meetingTimerBadge');
  var meetingTimerValue = document.getElementById('meetingTimerValue');
  var upgradeInRoomBtn = document.getElementById('upgradeInRoomBtn');
  var timeLimitModal = document.getElementById('timeLimitModal');
  var timeLimitUpgradeBtn = document.getElementById('timeLimitUpgradeBtn');
  var planModal = document.getElementById('planModal');
  var closePlanModalBtn = document.getElementById('closePlanModalBtn');
  var planModalNote = document.getElementById('planModalNote');
  var meetingExpired = false;

  function formatCountdown(sec) {
    var s = Math.max(0, Math.floor(sec));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = (m < 10 ? '0' : '') + m;
    var ss = (r < 10 ? '0' : '') + r;
    return h > 0 ? (h + ':' + mm + ':' + ss) : (mm + ':' + ss);
  }
  function renderPlanModalCards() {
    document.querySelectorAll('#planModal .plan-card').forEach(function (card) {
      var p = card.getAttribute('data-plan');
      var isCur = p === roomPlan;
      card.classList.toggle('active', isCur);
      var btn = card.querySelector('.choose-plan-btn');
      if (btn) {
        btn.disabled = isCur;
        btn.textContent = isCur ? '✓ Đang áp dụng' : ('Nâng cấp ' + PLANS[p].name);
      }
    });
  }
  function tickTimer() {
    var rem = Math.max(0, Math.ceil((roomCreatedAt + roomDurationMinutes * 60 * 1000 - Date.now()) / 1000));
    if (meetingTimerValue) meetingTimerValue.textContent = formatCountdown(rem);
    if (meetingTimerBadge) {
      meetingTimerBadge.classList.toggle('warn', rem > 0 && rem <= 120);
      meetingTimerBadge.classList.toggle('expired', rem === 0);
    }
    if (rem === 0 && !meetingExpired) {
      meetingExpired = true;
      if (timeLimitModal) timeLimitModal.classList.remove('hidden');
    } else if (rem > 0 && meetingExpired) {
      meetingExpired = false;
      if (timeLimitModal) timeLimitModal.classList.add('hidden');
    }
  }
  renderPlanModalCards();
  tickTimer();
  setInterval(tickTimer, 1000);

  function openPlanModal() { renderPlanModalCards(); if (planModal) planModal.classList.remove('hidden'); }
  if (upgradeInRoomBtn) upgradeInRoomBtn.addEventListener('click', openPlanModal);
  if (timeLimitUpgradeBtn) timeLimitUpgradeBtn.addEventListener('click', function () {
    if (timeLimitModal) timeLimitModal.classList.add('hidden');
    openPlanModal();
  });
  if (closePlanModalBtn) closePlanModalBtn.addEventListener('click', function () {
    if (planModal) planModal.classList.add('hidden');
    if (meetingExpired && timeLimitModal) timeLimitModal.classList.remove('hidden');
  });
  document.querySelectorAll('#planModal .choose-plan-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var chosen = btn.getAttribute('data-plan') || 'pro';
      var info = PLANS[chosen] || PLANS.pro;
      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/upgrade', {
        method: 'POST',
        headers: roomHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ plan: chosen, durationLimitMinutes: info.maxMinutes })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          var d = res.data || {};
          if (!res.ok || !d.ok) {
            if (planModalNote) planModalNote.textContent = d.error || 'Vui lòng đăng nhập tài khoản để nâng cấp gói.';
            return;
          }
          localStorage.setItem('jpvn.userPlan', d.plan || chosen);
          roomPlan = d.plan || chosen;
          roomDurationMinutes = d.durationLimitMinutes || info.maxMinutes;
          meetingExpired = false;
          renderPlanModalCards();
          tickTimer();
          if (planModalNote) planModalNote.textContent = '✓ Đã nâng cấp lên gói ' + PLANS[roomPlan].name + ' (' + roomDurationMinutes + ' phút)!';
          setTimeout(function () { if (planModal) planModal.classList.add('hidden'); }, 600);
        })
        .catch(function () { showAlert('Không thể cập nhật gói lúc này.'); });
    });
  });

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

  var copyCodeBtn = document.getElementById('copyCodeBtn');
  var copyLabel = document.getElementById('copyLabel');
  var copyLinkBtn = document.getElementById('copyLinkBtn');
  var copyLinkLabel = document.getElementById('copyLinkLabel');
  var ttsToggleBtn = document.getElementById('ttsToggleBtn');
  var ttsBtnText = document.getElementById('ttsBtnText');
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
  var remoteVideo = document.getElementById('remoteVideo');
  var partnerPlaceholder = document.getElementById('partnerPlaceholder');
  var partnerStatusText = document.getElementById('partnerStatusText');

  var ttsEnabled = false;
  var spokenUtteranceIds = {};
  var focusedSentence = '';
  var clientId = sessionStorage.getItem('jpvn.clientId') || ('c-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8));
  sessionStorage.setItem('jpvn.clientId', clientId);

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
      if (res.ok && res.data && res.data.token) {
        roomToken = res.data.token;
        sessionStorage.setItem('jpvn.token.' + roomCode, roomToken);
        document.querySelectorAll('a[href*="/transcript.txt"]').forEach(function (a) {
          var base = a.getAttribute('href').split('?')[0];
          a.setAttribute('href', base + '?token=' + encodeURIComponent(roomToken));
        });
        connectStomp();
      }
    })
    .catch(function () {});

  window.addEventListener('beforeunload', function () {
    if (roomToken) {
      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/presence', {
        method: 'POST',
        headers: roomHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ clientId: clientId, leaving: true }),
        keepalive: true
      }).catch(function () {});
    }
  });
  var rtcPc = null;
  var rtcIceQueue = [];
  var isMakingOffer = false;
  var latencyBadge = document.getElementById('latencyBadge');
  var latencyValue = document.getElementById('latencyValue');

  var liveBadge = document.getElementById('liveBadge');
  var liveText = document.getElementById('liveText');
  var mediaAlert = document.getElementById('mediaAlert');

  var micToggleBtn = document.getElementById('micToggleBtn');
  var micBtnText = document.getElementById('micBtnText');
  var micStateLabel = document.getElementById('micStateLabel');
  var selfSeat = document.getElementById('selfSeat');
  var selfWave = document.getElementById('selfWave');

  var camToggleBtn = document.getElementById('camToggleBtn');
  var camBtnText = document.getElementById('camBtnText');
  var localVideo = document.getElementById('localVideo');
  var selfPlaceholder = document.getElementById('selfPlaceholder');
  var localStage = document.getElementById('localStage');
  var dailyStage = document.getElementById('dailyStage');
  var dailyToggleBtn = document.getElementById('dailyToggleBtn');
  var dailyBtnText = document.getElementById('dailyBtnText');
  var dailyFrame = null;

  var demoToggleBtn = document.getElementById('demoToggleBtn');
  var demoBtnText = document.getElementById('demoBtnText');
  var langSwitchBtn = document.getElementById('langSwitchBtn');
  var langSwitchText = document.getElementById('langSwitchText');
  var clearCaptionsBtn = document.getElementById('clearCaptionsBtn');
  var wsStatus = document.getElementById('wsStatus');
  var chunkCounter = document.getElementById('chunkCounter');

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

  var stompSocket = null;
  var stompReconnectTimer = null;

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

  function nowTime() {
    return new Date().toTimeString().slice(0, 8);
  }

  function updateLatency(seconds) {
    if (!latencyValue || !latencyBadge) return;
    latencyValue.textContent = seconds.toFixed(1).replace('.', ',') + ' s';
    latencyBadge.classList.remove('warn', 'slow');
    if (seconds >= 4.0) {
      latencyBadge.classList.add('slow');
    } else if (seconds >= 2.0) {
      latencyBadge.classList.add('warn');
    }
  }

  function updateChunkCount() {
    if (chunkCounter) {
      chunkCounter.textContent = 'Đoạn audio: ' + chunksSent;
    }
  }

  // Kiểm tra trạng thái backend (có OPENAI_API_KEY cho Whisper hay không)
  fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/status')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (data) {
        cloudAsrEnabled = !!data.cloudAsrEnabled;
      }
    })
    .catch(function () {});

  // Kết nối WebSocket STOMP gọn nhẹ (không phụ thuộc CDN ngoài)
  function connectStomp() {
    if (stompSocket && (stompSocket.readyState === WebSocket.OPEN || stompSocket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    var url = proto + '//' + window.location.host + '/ws';
    try {
      stompSocket = new WebSocket(url);
    } catch (e) {
      return;
    }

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
          if (wsStatus) {
            wsStatus.textContent = 'WS: Đã kết nối';
            wsStatus.classList.add('ok');
          }
          var tokHeader = roomToken ? ('X-Room-Token:' + roomToken + '\n') : '';
          stompSocket.send('SUBSCRIBE\nid:sub-room\ndestination:/topic/rooms/' + roomCode + '/subtitles\n' + tokHeader + '\n\0');
          stompSocket.send('SUBSCRIBE\nid:sub-rtc\ndestination:/topic/rooms/' + roomCode + '/rtc\n' + tokHeader + '\n\0');
          sendRtcSignal({ type: 'rtc-ready' });
        } else if (frame.indexOf('MESSAGE') === 0) {
          var bodyIdx = frame.indexOf('\n\n');
          if (bodyIdx !== -1) {
            var body = frame.slice(bodyIdx + 2);
            try {
              var payload = JSON.parse(body);
              if (payload && payload.type && payload.type.indexOf('rtc-') === 0) {
                handleRtcSignal(payload);
              } else {
                renderSubtitleEvent(payload);
              }
            } catch (err) {}
          }
        }
      }
    };

    stompSocket.onclose = function () {
      if (wsStatus) {
        wsStatus.textContent = 'WS: Mất kết nối…';
        wsStatus.classList.remove('ok');
      }
      stompReconnectTimer = setTimeout(connectStomp, 2500);
    };
  }

  if (roomToken) connectStomp();

  // Sao chép mã phòng
  if (copyCodeBtn) {
    copyCodeBtn.addEventListener('click', function () {
      var code = copyCodeBtn.getAttribute('data-code') || '';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(flashCopied, flashCopied);
      } else {
        flashCopied();
      }
    });
  }

  function flashCopied() {
    if (!copyLabel) return;
    copyLabel.textContent = 'Đã chép ✓';
    setTimeout(function () { copyLabel.textContent = 'Chép mã'; }, 1800);
  }

  // F06: Sao chép link mời vào thẳng phòng
  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', function () {
      var url = window.location.origin + '/rooms/' + encodeURIComponent(roomCode);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(flashLinkCopied, flashLinkCopied);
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

  // F05: Đọc bản dịch bằng giọng nói (TTS) hỗ trợ 5 ngôn ngữ VI / JA / EN / KO / ZH
  function speakTranslation(text, targetLang) {
    if (!ttsEnabled || !text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = SPEECH_LOCALE[targetLang] || 'ja-JP';
      u.rate = 1.02;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  if (ttsToggleBtn) {
    ttsToggleBtn.addEventListener('click', function () {
      ttsEnabled = !ttsEnabled;
      ttsToggleBtn.classList.toggle('active', ttsEnabled);
      ttsToggleBtn.setAttribute('aria-pressed', String(ttsEnabled));
      if (ttsBtnText) ttsBtnText.textContent = ttsEnabled ? 'Đọc dịch (TTS): Bật' : 'Đọc dịch (TTS): Tắt';
      if (!ttsEnabled && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    });
  }

  // F08: Trợ lý hỏi đáp & giải thích song ngữ
  if (chatToggleBtn && chatPanel) {
    chatToggleBtn.addEventListener('click', function () {
      var open = chatPanel.classList.toggle('hidden') === false;
      chatToggleBtn.classList.toggle('active', open);
      chatToggleBtn.setAttribute('aria-pressed', String(open));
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

  if (clearFocusBtn) {
    clearFocusBtn.addEventListener('click', function () { setChatFocus(''); });
  }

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
        headers: roomHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ question: q, focusSentence: focusedSentence })
      })
        .then(function (r) { return r.json(); })
        .then(function (res) {
          if (chatQuotaBadge && typeof res.remainingTurns === 'number') {
            chatQuotaBadge.textContent = 'Còn ' + res.remainingTurns + ' lượt';
          }
          var botDiv = document.createElement('div');
          botDiv.className = 'chat-msg bot';
          var viEl = document.createElement('div');
          viEl.textContent = res.answerVi || '';
          var jaEl = document.createElement('div');
          jaEl.className = 'jp-reply';
          jaEl.textContent = res.answerJa || '';
          botDiv.appendChild(viEl);
          botDiv.appendChild(jaEl);
          chatLog.appendChild(botDiv);
          chatLog.scrollTop = chatLog.scrollHeight;
        })
        .catch(function () {
          showAlert('Không thể kết nối trợ lý song ngữ.');
        })
        .finally(function () {
          if (chatSendBtn) chatSendBtn.disabled = false;
        });
    });
  }

  // F06: WebRTC P2P Video/Audio qua STOMP WebSocket
  function sendRtcSignal(msg) {
    if (!stompSocket || stompSocket.readyState !== WebSocket.OPEN) return;
    msg.senderId = clientId;
    var payload = JSON.stringify(msg);
    var tokHeader = roomToken ? ('X-Room-Token:' + roomToken + '\n') : '';
    stompSocket.send('SEND\ndestination:/app/rooms/' + roomCode + '/rtc\ncontent-type:application/json\n' + tokHeader + '\n' + payload + '\0');
  }

  function clearRemoteVideo() {
    if (remoteVideo) { remoteVideo.srcObject = null; remoteVideo.classList.add('hidden'); }
    if (partnerPlaceholder) partnerPlaceholder.classList.remove('hidden');
  }

  function closeRtc() {
    if (rtcPc) { try { rtcPc.close(); } catch (e) {} rtcPc = null; }
    rtcIceQueue = [];
    clearRemoteVideo();
  }

  function ensurePeerConnection() {
    if (rtcPc) return rtcPc;
    rtcPc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    rtcPc.onicecandidate = function (ev) {
      if (ev.candidate) sendRtcSignal({ type: 'rtc-ice', candidate: ev.candidate });
    };
    rtcPc.ontrack = function (ev) {
      var stream = (ev.streams && ev.streams[0]) ? ev.streams[0] : new MediaStream([ev.track]);
      if (remoteVideo) {
        remoteVideo.srcObject = stream;
        remoteVideo.classList.remove('hidden');
        remoteVideo.play().catch(function () {});
      }
      if (partnerPlaceholder) partnerPlaceholder.classList.add('hidden');
      if (partnerStatusText) partnerStatusText.textContent = 'Đối phương đã kết nối ✓';
    };
    syncLocalTracksToPeer();
    return rtcPc;
  }

  function syncLocalTracksToPeer() {
    if (!rtcPc) return;
    var desired = [];
    if (videoStream) videoStream.getVideoTracks().forEach(function (t) { desired.push({ track: t, stream: videoStream }); });
    if (audioStream) audioStream.getAudioTracks().forEach(function (t) { desired.push({ track: t, stream: audioStream }); });
    var senders = rtcPc.getSenders();
    desired.forEach(function (item) {
      var existing = senders.find(function (s) { return s.track && s.track.kind === item.track.kind; });
      if (existing) {
        if (existing.track !== item.track) existing.replaceTrack(item.track).catch(function () {});
      } else {
        rtcPc.addTrack(item.track, item.stream);
      }
    });
  }

  function startOfferNegotiation() {
    if (isMakingOffer) return;
    var pc = ensurePeerConnection();
    syncLocalTracksToPeer();
    isMakingOffer = true;
    pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
      .then(function (offer) { return pc.setLocalDescription(offer); })
      .then(function () { sendRtcSignal({ type: 'rtc-offer', sdp: pc.localDescription }); })
      .catch(function () {})
      .finally(function () { isMakingOffer = false; });
  }

  function handleRtcSignal(msg) {
    if (!msg || msg.senderId === clientId) return;
    if (partnerStatusText) partnerStatusText.textContent = 'Đối phương đã vào phòng ✓';
    if (msg.type === 'rtc-ready') {
      if (videoStream || audioStream) startOfferNegotiation();
      return;
    }
    if (msg.type === 'rtc-offer' && msg.sdp) {
      var pc = ensurePeerConnection();
      pc.setRemoteDescription(new RTCSessionDescription(msg.sdp))
        .then(function () { syncLocalTracksToPeer(); return pc.createAnswer(); })
        .then(function (ans) { return pc.setLocalDescription(ans); })
        .then(function () {
          sendRtcSignal({ type: 'rtc-answer', sdp: pc.localDescription });
          while (rtcIceQueue.length) pc.addIceCandidate(new RTCIceCandidate(rtcIceQueue.shift())).catch(function () {});
        })
        .catch(function () {});
      return;
    }
    if (msg.type === 'rtc-answer' && msg.sdp && rtcPc) {
      rtcPc.setRemoteDescription(new RTCSessionDescription(msg.sdp))
        .then(function () {
          while (rtcIceQueue.length) rtcPc.addIceCandidate(new RTCIceCandidate(rtcIceQueue.shift())).catch(function () {});
        })
        .catch(function () {});
      return;
    }
    if (msg.type === 'rtc-ice' && msg.candidate) {
      if (rtcPc && rtcPc.remoteDescription) {
        rtcPc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(function () {});
      } else {
        rtcIceQueue.push(msg.candidate);
      }
    }
  }

  // Bật / ẩn cột bản gốc
  function applyShowOrig() {
    if (!captionsWrap || !showOrig) return;
    captionsWrap.classList.toggle('hide-orig', !showOrig.checked);
  }
  if (showOrig) {
    showOrig.addEventListener('change', applyShowOrig);
    applyShowOrig();
  }

  // Theo dõi cuộn lịch sử phụ đề
  if (captionsScroll) {
    captionsScroll.addEventListener('scroll', function () {
      var nearBottom = captionsScroll.scrollHeight - captionsScroll.scrollTop - captionsScroll.clientHeight < 36;
      autoScroll = nearBottom;
      if (scrollLatestBtn) {
        scrollLatestBtn.classList.toggle('hidden', autoScroll);
      }
    });
  }

  if (scrollLatestBtn) {
    scrollLatestBtn.addEventListener('click', function () {
      autoScroll = true;
      captionsScroll.scrollTop = captionsScroll.scrollHeight;
      scrollLatestBtn.classList.add('hidden');
    });
  }

  function scrollToBottomIfNeeded() {
    if (autoScroll && captionsScroll) {
      captionsScroll.scrollTop = captionsScroll.scrollHeight;
    }
  }

  function renderEmptyState() {
    if (!captionsList) return;
    captionsList.innerHTML = '<div class="cap-empty">Chưa có phụ đề. Bật micro, nhập câu bên dưới hoặc bật phụ đề mẫu.</div>';
  }

  // Hiển thị hoặc thay thế phụ đề tạm thời bằng bản đã chốt (T10)
  function renderSubtitleEvent(ev) {
    if (!captionsList || !ev) return;
    var empty = captionsList.querySelector('.cap-empty');
    if (empty) empty.remove();

    var safeId = ev.utteranceId ? String(ev.utteranceId) : '';
    var escId = (safeId && window.CSS && CSS.escape) ? CSS.escape(safeId) : safeId.replace(/["\\]/g, '\\$&');
    var row = safeId
      ? captionsList.querySelector('.cap-row[data-utterance-id="' + escId + '"]')
      : null;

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
    if (latSec !== null) {
      updateLatency(latSec);
    }

    var origCell = document.createElement('div');
    origCell.className = 'cap-cell cap-orig-col';
    origCell.innerHTML =
      '<div class="cap-meta"><span>' + escapeHtml(ev.speaker || 'Bạn') + '</span><span>·</span><span>' + escapeHtml(timeLabel) + '</span>' +
      (ev.provisional ? '<span class="cap-badge-prov">· Bản tạm thời</span>' : '') + '</div>' +
      '<div class="cap-text' + (origIsJp ? ' jp' : '') + '"></div>';
    origCell.querySelector('.cap-text').textContent = ev.originalText || '';

    var transCell = document.createElement('div');
    transCell.className = 'cap-cell';
    var metaRight = ev.provisional
      ? 'Đang dịch…'
      : ('Đã chốt' + (latSec !== null ? ' · ' + latSec.toFixed(1).replace('.', ',') + ' s' : ''));
    transCell.innerHTML =
      '<div class="cap-meta"><span>' + escapeHtml(metaRight) + '</span></div>' +
      '<div class="cap-text' + (transIsJp ? ' jp' : '') + '"></div>';
    transCell.querySelector('.cap-text').textContent = ev.translatedText || '';

    row.innerHTML = '';
    row.appendChild(origCell);
    row.appendChild(transCell);
    row.title = 'Bấm để hỏi trợ lý song ngữ về câu này (F08)';
    row.onclick = function () { setChatFocus(ev.originalText || ''); };
    scrollToBottomIfNeeded();

    if (!ev.provisional && ev.utteranceId && !spokenUtteranceIds[ev.utteranceId]) {
      spokenUtteranceIds[ev.utteranceId] = true;
      speakTranslation(ev.translatedText, ev.targetLang);
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  // Gửi câu văn bản lên backend để dịch 2 chiều và broadcast WebSocket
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
        provisional: !!provisional,
        utteranceId: utteranceId || genId()
      })
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (d) {
          if (!r.ok && d && d.error) {
            showAlert(d.error);
            if (r.status === 403 && d.expired && timeLimitModal) {
              meetingExpired = true;
              timeLimitModal.classList.remove('hidden');
            }
            return null;
          }
          return d;
        });
      })
      .then(function (ev) {
        // Render trực tiếp từ HTTP response phòng trường hợp WebSocket chưa kịp nhận
        if (ev && ev.utteranceId) {
          renderSubtitleEvent(ev);
        }
      })
      .catch(function () {});
  }

  if (quickSendForm && quickTextInput) {
    quickSendForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = quickTextInput.value.trim();
      if (!text) return;
      quickTextInput.value = '';
      if (quickSendBtn) quickSendBtn.disabled = true;
      var id = genId();
      sendUtterance(text, false, id).finally(function () {
        if (quickSendBtn) quickSendBtn.disabled = false;
        quickTextInput.focus();
      });
    });
  }

  // Mô phỏng phụ đề 2 cấp (chỉ bật khi người dùng bấm nút Phụ đề mẫu)
  function stepDemo() {
    if (!demoEnabled) return;
    var pair = DEMO_PAIRS[demoIndex % DEMO_PAIRS.length];
    demoIndex++;

    var id = genId();
    var origFull = selfIsJp ? pair.jp : pair.vi;
    var transFull = selfIsJp ? pair.vi : pair.jp;
    var origHalf = origFull.slice(0, Math.ceil(origFull.length * 0.55)) + '…';
    var transHalf = transFull.slice(0, Math.ceil(transFull.length * 0.55)) + '…';

    renderSubtitleEvent({
      utteranceId: id,
      speaker: pair.speaker,
      sourceLang: selfIsJp ? 'ja' : 'vi',
      targetLang: selfIsJp ? 'vi' : 'ja',
      originalText: origHalf,
      translatedText: transHalf,
      provisional: true,
      latencyMs: Math.round(Math.max(0.8, pair.latency - 0.5) * 1000),
      time: nowTime()
    });

    pendingTimeout = setTimeout(function () {
      renderSubtitleEvent({
        utteranceId: id,
        speaker: pair.speaker,
        sourceLang: selfIsJp ? 'ja' : 'vi',
        targetLang: selfIsJp ? 'vi' : 'ja',
        originalText: origFull,
        translatedText: transFull,
        provisional: false,
        latencyMs: Math.round(pair.latency * 1000),
        time: nowTime()
      });
    }, 1200);
  }

  function startDemoLoop() {
    stopDemoLoop();
    demoTimer = setInterval(stepDemo, 4200);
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
      if (demoEnabled) {
        stepDemo();
        startDemoLoop();
      } else {
        stopDemoLoop();
      }
    });
  }

  if (clearCaptionsBtn) {
    clearCaptionsBtn.addEventListener('click', function () {
      renderEmptyState();
    });
  }

  // F01: Ghi âm liên tục, chia đoạn 3.5 giây gửi lên backend (/api/rooms/{code}/audio)
  function startChunkRecording(stream) {
    if (typeof MediaRecorder === 'undefined') return;
    var mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '');

    function recordOneSlice() {
      if (!audioStream) return;
      try {
        var opts = mime ? { mimeType: mime } : undefined;
        mediaRecorder = new MediaRecorder(stream, opts);
      } catch (e) {
        return;
      }
      var parts = [];
      mediaRecorder.ondataavailable = function (ev) {
        if (ev.data && ev.data.size > 0) parts.push(ev.data);
      };
      mediaRecorder.onstop = function () {
        if (parts.length === 0) return;
        var blob = new Blob(parts, { type: mime || 'audio/webm' });
        if (blob.size < 1024) return;
        uploadAudioChunk(blob);
      };
      mediaRecorder.start();
    }

    recordOneSlice();
    chunkInterval = setInterval(function () {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
      if (audioStream) {
        recordOneSlice();
      }
    }, 3500);
  }

  function uploadAudioChunk(blob) {
    var form = new FormData();
    form.append('audio', blob, 'chunk-' + Date.now() + '.webm');
    form.append('speaker', displayName || 'Bạn');
    form.append('langHint', selfLangCode);
    form.append('targetLang', targetLangCode);
    form.append('tone', toneSelect ? toneSelect.value : 'polite');
    form.append('utteranceId', genId());

    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/audio', {
      method: 'POST',
      headers: roomHeaders(),
      body: form
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        chunksSent++;
        updateChunkCount();
        if (data.fallbackToBrowserAsr) {
          cloudAsrEnabled = false;
          if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
          if (mediaRecorder && mediaRecorder.state === 'recording') try { mediaRecorder.stop(); } catch (e) {}
          mediaRecorder = null;
          if (data.warning) {
            showAlert(data.warning);
          }
          if (audioStream && !recognition) {
            startBrowserSpeechRecognition();
            if (micStateLabel) micStateLabel.textContent = 'Đang nghe (' + (SPEECH_LOCALE[selfLangCode] || 'vi-VN') + ')';
          }
        }
      })
      .catch(function () {});
  }

  // Đổi nhanh ngôn ngữ micro đang nghe (vi-VN <-> ja-JP)
  if (langSwitchBtn) {
    langSwitchBtn.addEventListener('click', function () {
      selfIsJp = !selfIsJp;
      selfLangCode = selfIsJp ? 'ja' : 'vi';
      if (langSwitchText) langSwitchText.textContent = 'Nghe: ' + (selfIsJp ? '日本語' : 'Tiếng Việt');
      if (recognition) {
        var oldRec = recognition;
        recognition = null;
        try { oldRec.stop(); } catch (e) {}
        setTimeout(function () {
          if (audioStream) startBrowserSpeechRecognition();
        }, 250);
      }
      if (audioStream && micStateLabel) {
        micStateLabel.textContent = 'Đang nghe (' + (selfIsJp ? 'ja-JP' : 'vi-VN') + ')';
      }
    });
  }

  // Web Speech API trực tiếp trên trình duyệt (hiển thị bản tạm ngay lập tức + dịch song song)
  function startBrowserSpeechRecognition() {
    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showAlert('Trình duyệt hiện tại không hỗ trợ Web Speech API. Hãy dùng Chrome/Edge hoặc cấu hình OPENAI_API_KEY hợp lệ.');
      return;
    }
    if (cloudAsrEnabled || recognition) return;
    try {
      recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = SPEECH_LOCALE[selfLangCode] || 'vi-VN';

      recognition.onstart = function () {
        if (micStateLabel) micStateLabel.textContent = 'Đang nghe (' + recognition.lang + ')';
      };

      recognition.onresult = function (event) {
        var interim = '';
        var finalText = '';
        for (var i = event.resultIndex; i < event.results.length; i++) {
          var res = event.results[i];
          if (res.isFinal) {
            finalText += res[0].transcript;
          } else {
            interim += res[0].transcript;
          }
        }
        if (interim.trim()) {
          if (!activeUtteranceId) activeUtteranceId = genId();
          // Hiện ngay câu đang nói (0ms) để người dùng thấy micro đã bắt giọng nói
          renderSubtitleEvent({
            utteranceId: activeUtteranceId,
            speaker: displayName || 'Bạn',
            sourceLang: selfLangCode,
            targetLang: targetLangCode,
            originalText: interim.trim(),
            translatedText: 'Đang dịch…',
            provisional: true,
            time: nowTime()
          });
          var now = Date.now();
          if (now - lastInterimSentAt > 800) {
            lastInterimSentAt = now;
            sendUtterance(interim, true, activeUtteranceId);
          }
        }
        if (finalText.trim()) {
          var id = activeUtteranceId || genId();
          activeUtteranceId = null;
          renderSubtitleEvent({
            utteranceId: id,
            speaker: displayName || 'Bạn',
            sourceLang: selfLangCode,
            targetLang: targetLangCode,
            originalText: finalText.trim(),
            translatedText: 'Đang chốt bản dịch…',
            provisional: true,
            time: nowTime()
          });
          sendUtterance(finalText, false, id);
        }
      };

      recognition.onerror = function (e) {
        if (!e || e.error === 'no-speech' || e.error === 'aborted') return;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          showAlert('Trình duyệt đang chặn quyền nhận dạng giọng nói. Hãy cho phép Micro cho localhost.');
        } else if (e.error === 'network') {
          showAlert('Web Speech API cần kết nối mạng (hoặc bị chặn trên Brave/Firefox). Hãy thử trên Chrome/Edge.');
        } else if (e.error === 'audio-capture') {
          showAlert('Không thu được âm thanh từ micro. Kiểm tra thiết bị micro mặc định trên Windows.');
        }
      };

      recognition.onend = function () {
        if (audioStream && recognition) {
          var current = recognition;
          setTimeout(function () {
            if (audioStream && recognition === current) {
              try { current.start(); } catch (err) {}
            }
          }, 250);
        }
      };

      recognition.start();
    } catch (e) {
      recognition = null;
    }
  }

  function stopMic() {
    if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      try { mediaRecorder.stop(); } catch (e) {}
    }
    mediaRecorder = null;
    if (recognition) {
      var rec = recognition;
      recognition = null;
      try { rec.stop(); } catch (e) {}
    }
    activeUtteranceId = null;
    if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = null; }
    if (audioCtx) { audioCtx.close().catch(function () {}); audioCtx = null; analyser = null; }
    if (audioStream) {
      audioStream.getTracks().forEach(function (t) { t.stop(); });
      audioStream = null;
    }
    setWaveHeights(0);
    if (selfSeat) selfSeat.classList.remove('speaking');
    if (liveBadge) liveBadge.classList.remove('is-live');
    if (liveText) liveText.textContent = 'Chờ bật micro';
    if (micToggleBtn) {
      micToggleBtn.classList.remove('live-on');
      micToggleBtn.setAttribute('aria-pressed', 'false');
    }
    if (micBtnText) micBtnText.textContent = 'Bật micro';
    if (micStateLabel) micStateLabel.textContent = 'Micro đang tắt';
  }

  function setWaveHeights(level) {
    if (!selfWave) return;
    var bars = selfWave.querySelectorAll('span');
    var weights = [0.45, 0.75, 1.0, 0.85, 1.0, 0.7, 0.4];
    for (var i = 0; i < bars.length; i++) {
      var h = level > 0.02 ? Math.max(4, Math.min(18, Math.round(4 + level * 22 * weights[i]))) : 4;
      bars[i].style.height = h + 'px';
    }
  }

  function animateWave() {
    if (!analyser) return;
    var data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(data);
    var sum = 0;
    for (var i = 0; i < data.length; i++) {
      var v = (data[i] - 128) / 128;
      sum += v * v;
    }
    var rms = Math.sqrt(sum / data.length);
    setWaveHeights(rms * 3.5);
    if (selfSeat) selfSeat.classList.toggle('speaking', rms > 0.035);
    waveRaf = requestAnimationFrame(animateWave);
  }

  if (micToggleBtn) {
    micToggleBtn.addEventListener('click', function () {
      clearAlert();
      if (audioStream) {
        stopMic();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showAlert('Trình duyệt không hỗ trợ truy cập micro hoặc trang chưa chạy trên HTTPS / localhost.');
        return;
      }
      var savedMic = localStorage.getItem('jpvn.micDeviceId') || '';
      var audioConstraint = savedMic ? { deviceId: { ideal: savedMic } } : true;
      navigator.mediaDevices.getUserMedia({ audio: audioConstraint })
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
          } else {
            startBrowserSpeechRecognition();
          }
          startOfferNegotiation();

          if (liveBadge) liveBadge.classList.add('is-live');
          if (liveText) liveText.textContent = 'Đang thu âm';
          micToggleBtn.classList.add('live-on');
          micToggleBtn.setAttribute('aria-pressed', 'true');
          if (micBtnText) micBtnText.textContent = 'Tắt micro';
          if (micStateLabel) micStateLabel.textContent = cloudAsrEnabled ? 'Whisper ASR' : 'Thu âm 3,5s + Speech API';
        })
        .catch(function () {
          showAlert('Không thể mở micro. Hãy kiểm tra quyền micro trong cài đặt trình duyệt.');
        });
    });
  }

  // Bật / tắt camera nội bộ
  function stopCam() {
    if (videoStream) {
      videoStream.getTracks().forEach(function (t) { t.stop(); });
      videoStream = null;
    }
    if (rtcPc) {
      rtcPc.getSenders().forEach(function (s) {
        if (s.track && s.track.kind === 'video') s.replaceTrack(null).catch(function () {});
      });
    }
    if (localVideo) {
      localVideo.srcObject = null;
      localVideo.classList.add('hidden');
    }
    if (selfPlaceholder) selfPlaceholder.classList.remove('hidden');
    if (camToggleBtn) {
      camToggleBtn.classList.remove('live-on');
      camToggleBtn.setAttribute('aria-pressed', 'false');
    }
    if (camBtnText) camBtnText.textContent = 'Bật camera';
  }

  if (camToggleBtn) {
    camToggleBtn.addEventListener('click', function () {
      clearAlert();
      if (videoStream) {
        stopCam();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showAlert('Trình duyệt không hỗ trợ camera.');
        return;
      }
      var savedCam = localStorage.getItem('jpvn.camDeviceId') || '';
      var videoConstraint = savedCam ? { deviceId: { ideal: savedCam } } : true;
      navigator.mediaDevices.getUserMedia({ video: videoConstraint })
        .then(function (stream) {
          videoStream = stream;
          if (localVideo) {
            localVideo.srcObject = stream;
            localVideo.classList.remove('hidden');
          }
          if (selfPlaceholder) selfPlaceholder.classList.add('hidden');
          camToggleBtn.classList.add('live-on');
          camToggleBtn.setAttribute('aria-pressed', 'true');
          if (camBtnText) camBtnText.textContent = 'Tắt camera';
          startOfferNegotiation();
        })
        .catch(function () {
          showAlert('Không thể mở camera. Kiểm tra thiết bị hoặc quyền camera của trình duyệt.');
        });
    });
  }

  // Kết nối / ngắt kết nối Daily Video SDK
  function loadDailyScript() {
    if (window.DailyIframe) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://unpkg.com/@daily-co/daily-js';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Không tải được thư viện Daily SDK.')); };
      document.head.appendChild(s);
    });
  }

  function stopDaily() {
    if (dailyFrame) {
      try { dailyFrame.leave(); dailyFrame.destroy(); } catch (e) {}
      dailyFrame = null;
    }
    if (dailyStage) {
      dailyStage.innerHTML = '';
      dailyStage.classList.add('hidden');
    }
    if (localStage) localStage.classList.remove('hidden');
    if (dailyToggleBtn) {
      dailyToggleBtn.classList.remove('live-on');
      dailyToggleBtn.setAttribute('aria-pressed', 'false');
    }
    if (dailyBtnText) dailyBtnText.textContent = 'Gọi video Daily';
  }

  if (dailyToggleBtn) {
    dailyToggleBtn.addEventListener('click', function () {
      clearAlert();
      if (dailyFrame) {
        stopDaily();
        return;
      }
      if (dailyBtnText) dailyBtnText.textContent = 'Đang kết nối…';
      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/daily', { headers: roomHeaders() })
        .then(function (r) { return r.json(); })
        .then(function (session) {
          if (!session || !session.enabled || !session.roomUrl) {
            if (dailyBtnText) dailyBtnText.textContent = 'Gọi video Daily';
            showAlert((session && (session.error || session.message)) || 'Chưa cấu hình DAILY_API_KEY.');
            return;
          }
          return loadDailyScript().then(function () {
            stopCam();
            if (localStage) localStage.classList.add('hidden');
            if (dailyStage) dailyStage.classList.remove('hidden');
            dailyFrame = window.DailyIframe.createFrame(dailyStage, {
              iframeStyle: { width: '100%', height: '100%', border: '0' },
              showLeaveButton: true
            });
            dailyFrame.on('left-meeting', stopDaily);
            dailyFrame.join({ url: session.roomUrl, token: session.token || undefined });
            dailyToggleBtn.classList.add('live-on');
            dailyToggleBtn.setAttribute('aria-pressed', 'true');
            if (dailyBtnText) dailyBtnText.textContent = 'Rời video Daily';
          });
        })
        .catch(function (err) {
          if (dailyBtnText) dailyBtnText.textContent = 'Gọi video Daily';
          showAlert('Không thể kết nối Daily: ' + (err && err.message ? err.message : 'lỗi mạng'));
        });
    });
  }

  window.addEventListener('beforeunload', function () {
    stopMic();
    stopCam();
    stopDaily();
    closeRtc();
    stopDemoLoop();
    if (stompReconnectTimer) clearTimeout(stompReconnectTimer);
    if (stompSocket) { try { stompSocket.close(); } catch (e) {} }
  });
})();
