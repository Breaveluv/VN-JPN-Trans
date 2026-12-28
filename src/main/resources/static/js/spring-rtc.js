// JP-VN Translate (Spring Boot) · WebRTC P2P Video/Audio qua STOMP & Daily Video SDK
window.createSpringRtcController = function (opts) {
  var roomCode = opts.roomCode;
  var clientId = opts.clientId;
  var roomHeaders = opts.roomHeaders;
  var sendStompRtc = opts.sendStompRtc;
  var getStreams = opts.getStreams;
  var stopCam = opts.stopCam;
  var showAlert = opts.showAlert;
  var clearAlert = opts.clearAlert;

  var remoteVideo = document.getElementById('remoteVideo');
  var partnerPlaceholder = document.getElementById('partnerPlaceholder');
  var partnerStatusText = document.getElementById('partnerStatusText');
  var localStage = document.getElementById('localStage');
  var dailyStage = document.getElementById('dailyStage');
  var dailyToggleBtn = document.getElementById('dailyToggleBtn');
  var dailyBtnText = document.getElementById('dailyBtnText');

  var rtcPc = null;
  var rtcIceQueue = [];
  var isMakingOffer = false;
  var dailyFrame = null;

  function clearRemoteVideo() {
    if (remoteVideo) { remoteVideo.srcObject = null; remoteVideo.classList.add('hidden'); }
    if (partnerPlaceholder) partnerPlaceholder.classList.remove('hidden');
  }

  function closeRtc() {
    if (rtcPc) { try { rtcPc.close(); } catch (_) {} rtcPc = null; }
    rtcIceQueue = [];
    clearRemoteVideo();
  }

  function clearVideoTrack() {
    if (!rtcPc) return;
    rtcPc.getSenders().forEach(function (s) {
      if (s.track && s.track.kind === 'video') s.replaceTrack(null).catch(function () {});
    });
  }

  function syncLocalTracksToPeer() {
    if (!rtcPc) return;
    var st = getStreams ? getStreams() : {};
    var desired = [];
    if (st.videoStream) st.videoStream.getVideoTracks().forEach(function (t) { desired.push({ track: t, stream: st.videoStream }); });
    if (st.audioStream) st.audioStream.getAudioTracks().forEach(function (t) { desired.push({ track: t, stream: st.audioStream }); });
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

  function ensurePeerConnection() {
    if (rtcPc) return rtcPc;
    rtcPc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    rtcPc.onicecandidate = function (ev) {
      if (ev.candidate) sendStompRtc({ type: 'rtc-ice', candidate: ev.candidate });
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

  function startOfferNegotiation() {
    if (isMakingOffer) return;
    var pc = ensurePeerConnection();
    syncLocalTracksToPeer();
    isMakingOffer = true;
    pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
      .then(function (offer) { return pc.setLocalDescription(offer); })
      .then(function () { sendStompRtc({ type: 'rtc-offer', sdp: pc.localDescription }); })
      .catch(function () {})
      .finally(function () { isMakingOffer = false; });
  }

  function handleSignal(msg) {
    if (!msg || msg.senderId === clientId) return;
    if (partnerStatusText) partnerStatusText.textContent = 'Đối phương đã vào phòng ✓';
    if (msg.type === 'rtc-ready') {
      var st = getStreams ? getStreams() : {};
      if (st.videoStream || st.audioStream) startOfferNegotiation();
      return;
    }
    if (msg.type === 'rtc-offer' && msg.sdp) {
      var pc = ensurePeerConnection();
      pc.setRemoteDescription(new RTCSessionDescription(msg.sdp))
        .then(function () { syncLocalTracksToPeer(); return pc.createAnswer(); })
        .then(function (ans) { return pc.setLocalDescription(ans); })
        .then(function () {
          sendStompRtc({ type: 'rtc-answer', sdp: pc.localDescription });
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
      try { dailyFrame.leave(); dailyFrame.destroy(); } catch (_) {}
      dailyFrame = null;
    }
    if (dailyStage) { dailyStage.innerHTML = ''; dailyStage.classList.add('hidden'); }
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
      if (dailyFrame) { stopDaily(); return; }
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
            if (stopCam) stopCam();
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

  return {
    startOfferNegotiation: startOfferNegotiation,
    handleSignal: handleSignal,
    clearVideoTrack: clearVideoTrack,
    closeRtc: closeRtc,
    stopDaily: stopDaily
  };
};
