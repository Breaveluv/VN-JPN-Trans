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

  var headerPlanBtn = document.getElementById('headerPlanBtn');
  var upgradeInRoomBtn = document.getElementById('upgradeInRoomBtn');
  var meetingTimerBadge = document.getElementById('meetingTimerBadge');
  var meetingTimerValue = document.getElementById('meetingTimerValue');
  var timeLimitModal = document.getElementById('timeLimitModal');
  var timeLimitDesc = document.getElementById('timeLimitDesc');
  var timeLimitUpgradeBtn = document.getElementById('timeLimitUpgradeBtn');
  var timeLimitExportBtn = document.getElementById('timeLimitExportBtn');
  var timeLimitLeaveBtn = document.getElementById('timeLimitLeaveBtn');
  var planModal = document.getElementById('planModal');
  var closePlanModalBtn = document.getElementById('closePlanModalBtn');
  var planModalNote = document.getElementById('planModalNote');

  var PLANS = {
    free: { name: 'Free', maxMinutes: 15, badge: '✨ Gói Free · 15p', cls: '' },
    pro: { name: 'Pro', maxMinutes: 60, badge: '⚡ Gói Pro · 60p', cls: 'pro' },
    business: { name: 'Business', maxMinutes: 240, badge: '💎 Business · 4 giờ', cls: 'business' }
  };
  var roomPlan = (localStorage.getItem('jpvn.userPlan') || 'free').toLowerCase();
  if (!PLANS[roomPlan]) roomPlan = 'free';
  var roomToken = sessionStorage.getItem('jpvn.token.' + roomCode) || '';
  var roomCreatedAt = Date.now();
  var roomDurationMinutes = PLANS[roomPlan].maxMinutes;
  var meetingTimerId = null;
  var meetingExpired = false;
  var twoMinWarnShown = false;

  function roomHeaders(extra) {
    var h = extra ? Object.assign({}, extra) : {};
    if (roomToken) h['x-room-token'] = roomToken;
    return h;
  }

  function updateExportLinks() {
    var href = '/api/rooms/' + encodeURIComponent(roomCode) + '/transcript.txt'
      + (roomToken ? ('?token=' + encodeURIComponent(roomToken)) : '');
    if (timeLimitExportBtn) timeLimitExportBtn.href = href;
    var topExport = document.getElementById('exportTxtLink');
    if (topExport) topExport.href = href;
  }
  updateExportLinks();

  function renderPlanBadges() {
    var info = PLANS[roomPlan] || PLANS.free;
    if (headerPlanBtn) {
      headerPlanBtn.textContent = info.badge;
      headerPlanBtn.className = 'plan-pill' + (info.cls ? (' ' + info.cls) : '');
    }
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

  function formatCountdown(sec) {
    var s = Math.max(0, Math.floor(sec));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = (m < 10 ? '0' : '') + m;
    var ss = (r < 10 ? '0' : '') + r;
    return h > 0 ? (h + ':' + mm + ':' + ss) : (mm + ':' + ss);
  }

  function tickMeetingTimer() {
    var endAt = roomCreatedAt + roomDurationMinutes * 60 * 1000;
    var remSec = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    if (meetingTimerValue) meetingTimerValue.textContent = formatCountdown(remSec);
    if (meetingTimerBadge) {
      meetingTimerBadge.classList.toggle('warn', remSec > 0 && remSec <= 120);
      meetingTimerBadge.classList.toggle('expired', remSec === 0);
    }
    if (remSec > 0 && remSec <= 120 && !twoMinWarnShown) {
      twoMinWarnShown = true;
      showAlert('⏰ Phiên họp còn dưới 2 phút (giới hạn ' + roomDurationMinutes + ' phút). Bấm "✨ Nâng cấp" để gia hạn ngay!');
    }
    if (remSec === 0 && !meetingExpired) {
      meetingExpired = true;
      stopMic();
      if (timeLimitDesc) {
        timeLimitDesc.textContent = 'Phòng ' + roomCode + ' đã hết giới hạn ' + roomDurationMinutes + ' phút của gói ' + (PLANS[roomPlan] ? PLANS[roomPlan].name : 'Free') + '. Nâng cấp gói để gia hạn thêm thời gian ngay lập tức!';
      }
      if (timeLimitModal) timeLimitModal.classList.remove('hidden');
    } else if (remSec > 0 && meetingExpired) {
      meetingExpired = false;
      if (timeLimitModal) timeLimitModal.classList.add('hidden');
    }
  }

  function startMeetingTimer() {
    renderPlanBadges();
    tickMeetingTimer();
    if (meetingTimerId) clearInterval(meetingTimerId);
    meetingTimerId = setInterval(tickMeetingTimer, 1000);
  }

  function openPlanModal() {
    renderPlanBadges();
    if (planModal) planModal.classList.remove('hidden');
  }
  if (headerPlanBtn) headerPlanBtn.addEventListener('click', openPlanModal);
  if (upgradeInRoomBtn) upgradeInRoomBtn.addEventListener('click', openPlanModal);
  if (timeLimitUpgradeBtn) timeLimitUpgradeBtn.addEventListener('click', function () {
    if (timeLimitModal) timeLimitModal.classList.add('hidden');
    openPlanModal();
  });
  if (timeLimitLeaveBtn) timeLimitLeaveBtn.addEventListener('click', function () {
    if (leaveRoomBtn) leaveRoomBtn.click();
  });
  if (closePlanModalBtn) closePlanModalBtn.addEventListener('click', function () {
    if (planModal) planModal.classList.add('hidden');
    if (meetingExpired && timeLimitModal) timeLimitModal.classList.remove('hidden');
  });
  if (planModal) {
    planModal.addEventListener('click', function (e) {
      if (e.target === planModal) {
        planModal.classList.add('hidden');
        if (meetingExpired && timeLimitModal) timeLimitModal.classList.remove('hidden');
      }
    });
  }
  document.querySelectorAll('#planModal .choose-plan-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var chosen = btn.getAttribute('data-plan') || 'pro';
      var info = PLANS[chosen] || PLANS.pro;
      localStorage.setItem('jpvn.userPlan', chosen);
      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/upgrade', {
        method: 'POST',
        headers: roomHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ plan: chosen, durationLimitMinutes: info.maxMinutes })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
        .then(function (res) {
          var d = res.data || {};
          if (!res.ok || !d.ok) {
            if (planModalNote) {
              planModalNote.textContent = d.error || 'Vui lòng đăng nhập tài khoản ở trang chủ để nâng cấp gói.';
            }
            return;
          }
          roomPlan = d.plan || chosen;
          roomDurationMinutes = d.durationLimitMinutes || info.maxMinutes;
          meetingExpired = false;
          twoMinWarnShown = false;
          renderPlanBadges();
          tickMeetingTimer();
          clearAlert();
          if (planModalNote) {
            planModalNote.textContent = '✓ Đã nâng cấp phòng lên gói ' + PLANS[roomPlan].name + ' (' + roomDurationMinutes + ' phút)!';
          }
          setTimeout(function () { if (planModal) planModal.classList.add('hidden'); }, 650);
        })
        .catch(function () { showAlert('Không thể cập nhật gói lúc này.'); });
    });
  });
  startMeetingTimer();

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
  if (selfLangSelect) selfLangSelect.value = selfLangCode;
  if (targetLangSelect) targetLangSelect.value = targetLangCode;

  document.title = 'Phòng ' + roomCode + ' · JP-VN';
  document.getElementById('roomCodeText').textContent = roomCode;
  document.getElementById('reconnectLink').href = '/reconnect.html?code=' + encodeURIComponent(roomCode) + '&attempt=1';
  var exportTxtLink = document.getElementById('exportTxtLink');
  if (exportTxtLink) exportTxtLink.href = '/api/rooms/' + encodeURIComponent(roomCode) + '/transcript.txt';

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
  var localVideo = document.getElementById('localVideo');
  var selfPlaceholder = document.getElementById('selfPlaceholder');
  var remoteVideo = document.getElementById('remoteVideo');
  var partnerPlaceholder = document.getElementById('partnerPlaceholder');
  var localStage = document.getElementById('localStage');
  var dailyStage = document.getElementById('dailyStage');
  var dailyToggleBtn = document.getElementById('dailyToggleBtn');
  var dailyBtnText = document.getElementById('dailyBtnText');
  var dailyFrame = null;

  var langSwitchBtn = document.getElementById('langSwitchBtn');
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

  var ws = null;
  var wsReconnectTimer = null;
  var wsPingTimer = null;
  var rtcPc = null;
  var remoteStream = null;
  var rtcIceQueue = [];
  var isMakingOffer = false;

  var RTC_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  };

  function sendSignal(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      msg.senderId = clientId;
      try { ws.send(JSON.stringify(msg)); } catch (e) {}
    }
  }

  function clearRemoteVideo() {
    remoteStream = null;
    if (remoteVideo) {
      remoteVideo.srcObject = null;
      remoteVideo.classList.add('hidden');
    }
    if (partnerPlaceholder) partnerPlaceholder.classList.remove('hidden');
  }

  function closeRtc() {
    if (rtcPc) {
      try { rtcPc.close(); } catch (e) {}
      rtcPc = null;
    }
    rtcIceQueue = [];
    clearRemoteVideo();
  }

  function ensurePeerConnection() {
    if (rtcPc) return rtcPc;
    rtcPc = new RTCPeerConnection(RTC_CONFIG);

    rtcPc.onicecandidate = function (ev) {
      if (ev.candidate) {
        sendSignal({ type: 'rtc-ice', candidate: ev.candidate });
      }
    };

    rtcPc.ontrack = function (ev) {
      if (!remoteStream) {
        remoteStream = new MediaStream();
      }
      // Gộp cả video và audio vào cùng 1 MediaStream để track audio không ghi đè mất hình
      if (!remoteStream.getTracks().some(function (t) { return t.id === ev.track.id; })) {
        remoteStream.addTrack(ev.track);
      }
      if (remoteVideo) {
        if (remoteVideo.srcObject !== remoteStream) {
          remoteVideo.srcObject = remoteStream;
        }
        if (ev.track.kind === 'video') {
          remoteVideo.classList.remove('hidden');
          if (partnerPlaceholder) partnerPlaceholder.classList.add('hidden');
          ev.track.onended = function () {
            if (remoteStream && remoteStream.getVideoTracks().every(function (t) { return t.readyState === 'ended'; })) {
              remoteVideo.classList.add('hidden');
              if (partnerPlaceholder) partnerPlaceholder.classList.remove('hidden');
            }
          };
        }
        var playPromise = remoteVideo.play();
        if (playPromise && playPromise.catch) {
          playPromise.catch(function () {
            // Nếu trình duyệt chặn autoplay có tiếng, bật muted tạm để hiện hình ngay
            remoteVideo.muted = true;
            remoteVideo.play().catch(function () {});
          });
        }
      }
    };

    rtcPc.onconnectionstatechange = function () {
      if (!rtcPc) return;
      if (rtcPc.connectionState === 'disconnected' || rtcPc.connectionState === 'failed' || rtcPc.connectionState === 'closed') {
        clearRemoteVideo();
      }
    };

    syncLocalTracksToPeer();
    return rtcPc;
  }

  function syncLocalTracksToPeer() {
    if (!rtcPc) return;
    var desiredTracks = [];
    if (videoStream) videoStream.getVideoTracks().forEach(function (t) { desiredTracks.push({ track: t, stream: videoStream }); });
    if (audioStream) audioStream.getAudioTracks().forEach(function (t) { desiredTracks.push({ track: t, stream: audioStream }); });

    var senders = rtcPc.getSenders();
    desiredTracks.forEach(function (item) {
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
    if (pc.signalingState !== 'stable') return;
    isMakingOffer = true;
    pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
      .then(function (offer) { return pc.setLocalDescription(offer); })
      .then(function () {
        sendSignal({ type: 'rtc-offer', sdp: pc.localDescription });
      })
      .catch(function () {})
      .finally(function () { isMakingOffer = false; });
  }

  function handleRtcSignal(msg) {
    if (!msg || msg.senderId === clientId) return;
    if (msg.type === 'rtc-ready') {
      if (videoStream || audioStream) {
        startOfferNegotiation();
      }
      return;
    }
    if (msg.type === 'rtc-offer' && msg.sdp) {
      var pc = ensurePeerConnection();
      var polite = clientId < (msg.senderId || '');
      var collision = isMakingOffer || pc.signalingState !== 'stable';
      if (collision && !polite) return;

      var prepare = collision ? pc.setLocalDescription({ type: 'rollback' }) : Promise.resolve();
      prepare
        .then(function () { return pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)); })
        .then(function () {
          syncLocalTracksToPeer();
          return pc.createAnswer();
        })
        .then(function (answer) { return pc.setLocalDescription(answer); })
        .then(function () {
          sendSignal({ type: 'rtc-answer', sdp: pc.localDescription });
          while (rtcIceQueue.length) {
            pc.addIceCandidate(new RTCIceCandidate(rtcIceQueue.shift())).catch(function () {});
          }
        })
        .catch(function () {});
      return;
    }
    if (msg.type === 'rtc-answer' && msg.sdp && rtcPc) {
      if (rtcPc.signalingState !== 'have-local-offer') return;
      rtcPc.setRemoteDescription(new RTCSessionDescription(msg.sdp))
        .then(function () {
          while (rtcIceQueue.length) {
            rtcPc.addIceCandidate(new RTCIceCandidate(rtcIceQueue.shift())).catch(function () {});
          }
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

  function updateLatency(seconds) {
    latencyValue.textContent = seconds.toFixed(1).replace('.', ',') + ' s';
    latencyBadge.classList.remove('warn', 'slow');
    if (seconds >= 4.0) latencyBadge.classList.add('slow');
    else if (seconds >= 2.0) latencyBadge.classList.add('warn');
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function updatePresence(count) {
    var n = Math.max(1, count || 1);
    if (participantBadge) {
      participantBadge.textContent = 'Trong phòng: ' + n + '/2';
      participantBadge.classList.toggle('ok', n >= 2);
    }
    if (partnerStatusText) {
      partnerStatusText.textContent = n >= 2
        ? 'Đối phương đã vào phòng ✓ (đồng bộ phụ đề thời gian thực)'
        : 'Đang chờ đối phương vào phòng…';
    }
  }

  var roomBlockedFull = false;

  function showRoomFullBlock() {
    roomBlockedFull = true;
    if (nameGateModal) nameGateModal.classList.add('hidden');
    if (roomFullDesc) {
      roomFullDesc.textContent = 'Phòng ' + roomCode + ' đã đủ tối đa 2/2 người tham gia nên bạn không thể vào phòng này. Vui lòng quay về trang chủ để tạo phòng mới hoặc chọn phòng khác.';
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
        if (!res.ok || !res.data || !res.data.token) {
          openJoinGate(true);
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

  fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/status?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data) return;
      cloudAsrEnabled = !!data.cloudAsrEnabled;
      if (data.createdAt) roomCreatedAt = data.createdAt;
      if (data.plan && PLANS[data.plan]) roomPlan = data.plan;
      if (data.durationLimitMinutes) roomDurationMinutes = Number(data.durationLimitMinutes);
      if (!isHost && data.hostName && !partnerDisplayName) {
        applyPartnerName(data.hostName, true);
      }
      startMeetingTimer();
      if (!data.exists) {
        showAlert('Phòng ' + roomCode + ' chưa được tạo hoặc đã đóng. Hãy kiểm tra lại mã phòng hoặc tạo phòng mới ở trang chủ.');
      } else if (data.isFull && !roomToken) {
        showRoomFullBlock();
      } else if (data.hasPassword && !roomToken) {
        openJoinGate(true);
      } else {
        ensurePublicRoomTokenAndConnect();
      }
      if (typeof data.participants === 'number') {
        updatePresence(data.participants);
      }
      if (chatQuotaBadge && typeof data.remainingChatTurns === 'number') {
        chatQuotaBadge.textContent = 'Còn ' + data.remainingChatTurns + ' lượt';
      }
      if (dailyToggleBtn && !data.dailyEnabled) {
        dailyToggleBtn.classList.add('hidden');
      }
    })
    .catch(function () { ensurePublicRoomTokenAndConnect(); });

  // F05: Đọc bản dịch bằng giọng nói (TTS) hỗ trợ 5 ngôn ngữ VI / JA / EN / KO / ZH
  function speakTranslation(text, targetLang) {
    if (!ttsEnabled || !text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var info = LANG_INFO[targetLang] || LANG_INFO.ja;
      u.lang = info.speech;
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
      if (!ttsEnabled && window.speechSynthesis) window.speechSynthesis.cancel();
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
      + (roomToken ? ('&token=' + encodeURIComponent(roomToken)) : '');
    ws = new WebSocket(wsUrl);

    ws.onopen = function () {
      wsStatus.textContent = 'WS: Đã kết nối';
      wsStatus.classList.add('ok');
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
          if (payload.plan && PLANS[payload.plan]) roomPlan = payload.plan;
          if (payload.durationLimitMinutes) roomDurationMinutes = Number(payload.durationLimitMinutes);
          meetingExpired = false;
          twoMinWarnShown = false;
          renderPlanBadges();
          tickMeetingTimer();
          clearAlert();
          if (timeLimitModal) timeLimitModal.classList.add('hidden');
          return;
        }
        if (payload.type === 'presence') {
          updatePresence(payload.participants);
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
      wsStatus.textContent = roomBlockedFull ? 'WS: Phòng đã đầy (2/2)' : 'WS: Đang nối lại…';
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

  leaveRoomBtn.addEventListener('click', function () {
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/leave', { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var s = d.durationSeconds || 1;
        var dur = s < 60 ? (s + ' giây') : (Math.floor(s / 60) + ' phút ' + (s % 60) + ' giây');
        window.location.href = '/ended.html?code=' + encodeURIComponent(roomCode) + '&duration=' + encodeURIComponent(dur);
      })
      .catch(function () {
        window.location.href = '/ended.html?code=' + encodeURIComponent(roomCode);
      });
  });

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

    var row = ev.utteranceId ? captionsList.querySelector('.cap-row[data-utterance-id="' + ev.utteranceId + '"]') : null;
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
    var metaRight = ev.provisional ? 'Đang dịch…' : ('Đã chốt' + (latSec !== null ? ' · ' + latSec.toFixed(1).replace('.', ',') + ' s' : ''));
    transCell.innerHTML =
      '<div class="cap-meta"><span>' + escapeHtml(metaRight) + '</span></div>' +
      '<div class="cap-text' + (transIsJp ? ' jp' : '') + '"></div>';
    transCell.querySelector('.cap-text').textContent = ev.translatedText || '';

    row.innerHTML = '';
    row.appendChild(origCell);
    row.appendChild(transCell);
    row.title = 'Bấm để hỏi trợ lý song ngữ về câu này (F08)';
    row.onclick = function () { setChatFocus(ev.originalText || ''); };
    if (autoScroll) captionsScroll.scrollTop = captionsScroll.scrollHeight;

    if (!ev.provisional && ev.utteranceId && !spokenUtteranceIds[ev.utteranceId]) {
      spokenUtteranceIds[ev.utteranceId] = true;
      speakTranslation(ev.translatedText, ev.targetLang);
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
        provisional: !!provisional,
        utteranceId: utteranceId || genId()
      })
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (data) {
          if (!r.ok && data && data.error) {
            showAlert(data.error);
            if (r.status === 403 && data.expired && timeLimitModal) {
              meetingExpired = true;
              stopMic();
              timeLimitModal.classList.remove('hidden');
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
    function recordOneSlice() {
      if (!audioStream) return;
      try { mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); } catch (e) { return; }
      var parts = [];
      mediaRecorder.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) parts.push(ev.data); };
      mediaRecorder.onstop = function () {
        if (!parts.length) return;
        var blob = new Blob(parts, { type: mime || 'audio/webm' });
        if (blob.size < 1024) return;
        var form = new FormData();
        form.append('audio', blob, 'chunk-' + Date.now() + '.webm');
        form.append('speaker', displayName || 'Bạn');
        form.append('senderId', clientId);
        form.append('langHint', selfLangCode);
        form.append('utteranceId', genId());
        fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/audio', { method: 'POST', body: form })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            chunksSent++;
            chunkCounter.textContent = 'Đoạn audio: ' + chunksSent;
            if (data && data.fallbackToBrowserAsr) {
              cloudAsrEnabled = false;
              if (audioStream && !recognition) startBrowserSpeechRecognition();
            }
          })
          .catch(function () {});
      };
      mediaRecorder.start();
    }
    recordOneSlice();
    chunkInterval = setInterval(function () {
      if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
      if (audioStream) recordOneSlice();
    }, 3500);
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
            sourceLang: selfLangCode, targetLang: selfIsJp ? 'vi' : 'ja',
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
    micBtnText.textContent = 'Bật micro';
    micStateLabel.textContent = 'Micro đang tắt';
  }

  micToggleBtn.addEventListener('click', function () {
    clearAlert();
    if (audioStream) { stopMic(); return; }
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
        startChunkRecording(stream);
        startBrowserSpeechRecognition();
        startOfferNegotiation();
        liveBadge.classList.add('is-live');
        liveText.textContent = 'Đang thu âm';
        micToggleBtn.classList.add('live-on');
        micBtnText.textContent = 'Tắt micro';
      })
      .catch(function () { showAlert('Không thể mở micro. Hãy kiểm tra quyền micro của trình duyệt.'); });
  });

  function stopCam() {
    if (videoStream) { videoStream.getTracks().forEach(function (t) { t.stop(); }); videoStream = null; }
    localVideo.srcObject = null;
    localVideo.classList.add('hidden');
    selfPlaceholder.classList.remove('hidden');
    camToggleBtn.classList.remove('live-on');
    camBtnText.textContent = 'Bật camera';
  }

  camToggleBtn.addEventListener('click', function () {
    clearAlert();
    if (videoStream) { stopCam(); return; }
    var savedCam = localStorage.getItem('jpvn.camDeviceId') || '';
    navigator.mediaDevices.getUserMedia({ video: savedCam ? { deviceId: { ideal: savedCam } } : true })
      .then(function (stream) {
        videoStream = stream;
        localVideo.srcObject = stream;
        localVideo.classList.remove('hidden');
        selfPlaceholder.classList.add('hidden');
        camToggleBtn.classList.add('live-on');
        camBtnText.textContent = 'Tắt camera';
        startOfferNegotiation();
      })
      .catch(function () { showAlert('Không thể mở camera.'); });
  });

  function loadDailyScript() {
    if (window.DailyIframe) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://unpkg.com/@daily-co/daily-js';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Không tải được Daily SDK.')); };
      document.head.appendChild(s);
    });
  }

  function stopDaily() {
    if (dailyFrame) { try { dailyFrame.leave(); dailyFrame.destroy(); } catch (e) {} dailyFrame = null; }
    dailyStage.innerHTML = '';
    dailyStage.classList.add('hidden');
    localStage.classList.remove('hidden');
    dailyToggleBtn.classList.remove('live-on');
    dailyBtnText.textContent = 'Gọi video Daily';
  }

  dailyToggleBtn.addEventListener('click', function () {
    clearAlert();
    if (dailyFrame) { stopDaily(); return; }
    dailyBtnText.textContent = 'Đang kết nối…';
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/daily')
      .then(function (r) { return r.json(); })
      .then(function (session) {
        if (!session || !session.enabled || !session.roomUrl) {
          dailyBtnText.textContent = 'Gọi video Daily';
          showAlert((session && session.message) || 'Chưa cấu hình DAILY_API_KEY trong Cloudflare Secrets.');
          return;
        }
        return loadDailyScript().then(function () {
          stopCam();
          localStage.classList.add('hidden');
          dailyStage.classList.remove('hidden');
          dailyFrame = window.DailyIframe.createFrame(dailyStage, {
            iframeStyle: { width: '100%', height: '100%', border: '0' },
            showLeaveButton: true
          });
          dailyFrame.on('left-meeting', stopDaily);
          dailyFrame.join({ url: session.roomUrl, token: session.token || undefined });
          dailyToggleBtn.classList.add('live-on');
          dailyBtnText.textContent = 'Rời video Daily';
        });
      })
      .catch(function () {
        dailyBtnText.textContent = 'Gọi video Daily';
        showAlert('Không thể kết nối Daily.');
      });
  });

  window.addEventListener('beforeunload', function () {
    stopMic(); stopCam(); stopDaily(); closeRtc();
    if (wsPingTimer) clearInterval(wsPingTimer);
    if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
    if (ws) try { ws.close(); } catch (e) {}
  });
})();
