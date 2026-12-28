// JP-VN Translate · Quản lý WebRTC P2P Video/Audio và dự phòng Daily Video SDK
window.createRoomRtcController = function (opts) {
  var roomCode = opts.roomCode;
  var clientId = opts.clientId;
  var roomHeaders = opts.roomHeaders || function (extra) { return extra || {}; };
  var sendSignal = opts.sendSignal;
  var getLocalStreams = opts.getLocalStreams;
  var stopCam = opts.stopCam;
  var stopMic = opts.stopMic;
  var showAlert = opts.showAlert;
  var clearAlert = opts.clearAlert;

  var remoteVideo = document.getElementById('remoteVideo');
  var partnerPlaceholder = document.getElementById('partnerPlaceholder');
  var localStage = document.getElementById('localStage');
  var dailyStage = document.getElementById('dailyStage');
  var dailyToggleBtn = document.getElementById('dailyToggleBtn');
  var dailyBtnText = document.getElementById('dailyBtnText');

  var rtcPc = null;
  var remoteStream = null;
  var rtcIceQueue = [];
  var isMakingOffer = false;
  var dailyFrame = null;
  var dailyConnecting = false;
  var dailyDismissedByUser = false;

  var RTC_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  };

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
      try { rtcPc.close(); } catch (_e) {}
      rtcPc = null;
    }
    rtcIceQueue = [];
    clearRemoteVideo();
  }

  function syncLocalTracksToPeer() {
    if (!rtcPc) return;
    var streams = getLocalStreams();
    var desiredTracks = [];
    if (streams.videoStream) streams.videoStream.getVideoTracks().forEach(function (t) { desiredTracks.push({ track: t, stream: streams.videoStream }); });
    if (streams.audioStream) streams.audioStream.getAudioTracks().forEach(function (t) { desiredTracks.push({ track: t, stream: streams.audioStream }); });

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

  function ensurePeerConnection() {
    if (rtcPc) return rtcPc;
    rtcPc = new RTCPeerConnection(RTC_CONFIG);

    rtcPc.onicecandidate = function (ev) {
      if (ev.candidate) sendSignal({ type: 'rtc-ice', candidate: ev.candidate });
    };

    rtcPc.ontrack = function (ev) {
      if (!remoteStream) remoteStream = new MediaStream();
      if (!remoteStream.getTracks().some(function (t) { return t.id === ev.track.id; })) {
        remoteStream.addTrack(ev.track);
      }
      if (remoteVideo) {
        if (remoteVideo.srcObject !== remoteStream) remoteVideo.srcObject = remoteStream;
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
        var p = remoteVideo.play();
        if (p && p.catch) {
          p.catch(function () {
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

  function clearVideoTrack() {
    if (!rtcPc) return;
    rtcPc.getSenders().forEach(function (s) {
      if (s.track && s.track.kind === 'video') {
        s.replaceTrack(null).catch(function () {});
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
      .then(function () { sendSignal({ type: 'rtc-offer', sdp: pc.localDescription }); })
      .catch(function () {})
      .finally(function () { isMakingOffer = false; });
  }

  function handleSignal(msg) {
    if (!msg || msg.senderId === clientId) return;
    if (msg.type === 'rtc-ready') {
      var streams = getLocalStreams();
      if (streams.videoStream || streams.audioStream) startOfferNegotiation();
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

  // ---- Daily Video SDK dự phòng ----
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

  function stopDaily(byUser) {
    if (byUser) dailyDismissedByUser = true;
    if (dailyFrame) { try { dailyFrame.leave(); dailyFrame.destroy(); } catch (_e) {} dailyFrame = null; }
    dailyConnecting = false;
    if (dailyStage) { dailyStage.innerHTML = ''; dailyStage.classList.add('hidden'); }
    if (localStage) localStage.classList.remove('hidden');
    if (dailyToggleBtn) dailyToggleBtn.classList.remove('live-on');
    if (dailyBtnText) dailyBtnText.textContent = '📹 Gọi video Daily';
  }

  function startDaily(isAuto) {
    if (dailyFrame || dailyConnecting) return;
    if (isAuto && dailyDismissedByUser) return;
    dailyConnecting = true;
    if (dailyBtnText) dailyBtnText.textContent = 'Đang kết nối…';
    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/daily', { headers: roomHeaders() })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        var session = res.data;
        if (!res.ok || !session || !session.enabled || !session.roomUrl) {
          dailyConnecting = false;
          if (dailyBtnText) dailyBtnText.textContent = '📹 Gọi video Daily';
          if (!isAuto) {
            showAlert((session && (session.error || session.message)) || 'Chưa cấu hình DAILY_API_KEY trong Cloudflare Secrets.');
          }
          return;
        }
        return loadDailyScript().then(function () {
          closeRtc();
          if (stopCam) stopCam();
          if (stopMic) stopMic();
          if (localStage) localStage.classList.add('hidden');
          if (dailyStage) dailyStage.classList.remove('hidden');
          dailyFrame = window.DailyIframe.createFrame(dailyStage, {
            iframeStyle: { width: '100%', height: '100%', border: '0' },
            showLeaveButton: true
          });
          dailyFrame.on('left-meeting', function () { stopDaily(true); });
          dailyFrame.join({ url: session.roomUrl, token: session.token || undefined });
          dailyConnecting = false;
          if (dailyToggleBtn) dailyToggleBtn.classList.add('live-on');
          if (dailyBtnText) dailyBtnText.textContent = 'Rời video Daily';
          if (isAuto) {
            showAlert('👥 Phòng nhóm (3+ người) đã tự động bật video nhóm Daily SFU để mọi người cùng thấy nhau mượt mà.');
          }
        });
      })
      .catch(function () {
        dailyConnecting = false;
        if (dailyBtnText) dailyBtnText.textContent = '📹 Gọi video Daily';
        if (!isAuto) showAlert('Không thể kết nối Daily.');
      });
  }

  if (dailyToggleBtn) {
    dailyToggleBtn.addEventListener('click', function () {
      clearAlert();
      if (dailyFrame) { stopDaily(true); return; }
      dailyDismissedByUser = false;
      startDaily(false);
    });
  }

  return {
    startOfferNegotiation: startOfferNegotiation,
    handleSignal: handleSignal,
    clearVideoTrack: clearVideoTrack,
    closeRtc: closeRtc,
    startDaily: startDaily,
    stopDaily: stopDaily,
    isDailyActive: function () { return !!dailyFrame || dailyConnecting; }
  };
};
