// JP-VN Translate · Quản lý Micro, Nhận dạng giọng nói (Whisper VAD + Web Speech), Camera & Chia sẻ màn hình
window.createRoomAsrController = function (opts) {
  var roomCode = opts.roomCode;
  var clientId = opts.clientId;
  var LANG_INFO = opts.LANG_INFO;
  var roomHeaders = opts.roomHeaders;
  var getState = opts.getState; // { displayName, selfLangCode, targetLangCode, tone, glossary }
  var genId = opts.genId;
  var nowTime = opts.nowTime;
  var showAlert = opts.showAlert;
  var clearAlert = opts.clearAlert;
  var onExpired = opts.onExpired;
  var renderSubtitleEvent = opts.renderSubtitleEvent;
  var sendUtterance = opts.sendUtterance;
  var onMediaChanged = opts.onMediaChanged;
  var onClearVideoTrack = opts.onClearVideoTrack;

  var liveBadge = document.getElementById('liveBadge');
  var liveText = document.getElementById('liveText');
  var micToggleBtn = document.getElementById('micToggleBtn');
  var micBtnText = document.getElementById('micBtnText');
  var micStateLabel = document.getElementById('micStateLabel');
  var selfSeat = document.getElementById('selfSeat');
  var selfWave = document.getElementById('selfWave');
  var chunkCounter = document.getElementById('chunkCounter');

  var camToggleBtn = document.getElementById('camToggleBtn');
  var camBtnText = document.getElementById('camBtnText');
  var screenShareBtn = document.getElementById('screenShareBtn');
  var screenBtnText = document.getElementById('screenBtnText');
  var localVideo = document.getElementById('localVideo');
  var selfPlaceholder = document.getElementById('selfPlaceholder');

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
      var rec;
      try { rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); } catch (_e) { return; }
      mediaRecorder = rec;
      rec._discard = false;
      var parts = [];
      speechDetected = !analyser;
      sliceStartedAt = Date.now();
      lastSpeechAt = sliceStartedAt;
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) parts.push(ev.data); };
      rec.onstop = function () {
        if (rec._discard || !parts.length) return;
        var blob = new Blob(parts, { type: mime || 'audio/webm' });
        if (blob.size < 1024) return;
        var st = getState();
        var form = new FormData();
        form.append('audio', blob, 'chunk-' + Date.now() + '.webm');
        form.append('speaker', st.displayName || 'Bạn');
        form.append('senderId', clientId);
        form.append('langHint', st.selfLangCode);
        form.append('targetLang', st.targetLangCode);
        form.append('tone', st.tone || 'polite');
        form.append('glossary', st.glossary || '');
        form.append('utteranceId', genId());
        try {
          var rawLocalMem = localStorage.getItem('jpvn.localMemory');
          if (rawLocalMem) form.append('memory', rawLocalMem);
        } catch (_e) {}
        fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/audio', { method: 'POST', headers: roomHeaders(), body: form })
          .then(function (r) {
            return r.json().catch(function () { return null; }).then(function (data) {
              return { ok: r.ok, status: r.status, data: data };
            });
          })
          .then(function (res) {
            if (!res.ok) {
              if (res.data && res.data.error && showAlert) showAlert(res.data.error);
              if (res.status === 403 && res.data && res.data.expired) {
                stopMic();
                if (onExpired) onExpired();
              } else if (res.status === 401 || res.status === 404) {
                stopMic();
              }
              return;
            }
            chunksSent++;
            if (chunkCounter) chunkCounter.textContent = 'Đoạn audio: ' + chunksSent;
            if (res.data && res.data.fallbackToBrowserAsr) {
              cloudAsrEnabled = false;
              if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
              if (mediaRecorder && mediaRecorder.state === 'recording') {
                mediaRecorder._discard = true;
                try { mediaRecorder.stop(); } catch (_e) {}
              }
              mediaRecorder = null;
              if (audioStream && !recognition) startBrowserSpeechRecognition();
            }
          })
          .catch(function () {});
      };
      rec.start();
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
        var oldRec = mediaRecorder;
        oldRec._discard = silentTimeout;
        try { oldRec.stop(); } catch (_e) {}
        if (audioStream) recordOneSlice();
      }
    }, 120);
  }

  function startBrowserSpeechRecognition() {
    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || cloudAsrEnabled || recognition) return;
    try {
      var st = getState();
      recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = (LANG_INFO[st.selfLangCode] || LANG_INFO.vi).speech;
      recognition.onstart = function () { if (micStateLabel) micStateLabel.textContent = 'Đang nghe (' + recognition.lang + ')'; };
      recognition.onresult = function (event) {
        var interim = '';
        var finalText = '';
        for (var i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
          else interim += event.results[i][0].transcript;
        }
        var cur = getState();
        if (interim.trim()) {
          if (!activeUtteranceId) activeUtteranceId = genId();
          renderSubtitleEvent({
            utteranceId: activeUtteranceId, speaker: 'Bạn',
            sourceLang: cur.selfLangCode, targetLang: cur.targetLangCode,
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
          var curRec = recognition;
          setTimeout(function () { if (audioStream && recognition === curRec) try { curRec.start(); } catch (_e) {} }, 250);
        }
      };
      recognition.start();
    } catch (_e) { recognition = null; }
  }

  function restartRecognition() {
    if (!recognition) return;
    var old = recognition;
    recognition = null;
    try { old.stop(); } catch (_e) {}
    setTimeout(function () { if (audioStream) startBrowserSpeechRecognition(); }, 250);
  }

  function setWaveHeights(level) {
    if (!selfWave) return;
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
    if (selfSeat) selfSeat.classList.toggle('speaking', rms > 0.035);
    waveRaf = requestAnimationFrame(animateWave);
  }

  function stopMic() {
    if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
    if (mediaRecorder && mediaRecorder.state === 'recording') try { mediaRecorder.stop(); } catch (_e) {}
    mediaRecorder = null;
    if (recognition) { var r = recognition; recognition = null; try { r.stop(); } catch (_e) {} }
    if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = null; }
    if (audioCtx) { audioCtx.close().catch(function () {}); audioCtx = null; analyser = null; }
    if (audioStream) { audioStream.getTracks().forEach(function (t) { t.stop(); }); audioStream = null; }
    setWaveHeights(0);
    if (selfSeat) selfSeat.classList.remove('speaking');
    if (liveBadge) liveBadge.classList.remove('is-live');
    if (liveText) liveText.textContent = 'Chờ bật micro';
    if (micToggleBtn) micToggleBtn.classList.remove('live-on');
    if (micBtnText) micBtnText.textContent = 'Micro';
    if (micStateLabel) micStateLabel.textContent = 'Micro đang tắt';
  }

  if (micToggleBtn) {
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
          if (onMediaChanged) onMediaChanged();
          if (liveBadge) liveBadge.classList.add('is-live');
          if (liveText) liveText.textContent = 'Đang thu âm';
          micToggleBtn.classList.add('live-on');
          if (micBtnText) micBtnText.textContent = 'Tắt mic';
        })
        .catch(function () { showAlert('Không thể mở micro. Hãy kiểm tra quyền micro của trình duyệt.'); });
    });
  }

  function stopCam() {
    if (videoStream) { videoStream.getTracks().forEach(function (t) { t.stop(); }); videoStream = null; }
    if (!screenStream) {
      if (localVideo) { localVideo.srcObject = null; localVideo.classList.add('hidden'); }
      if (selfPlaceholder) selfPlaceholder.classList.remove('hidden');
      if (onClearVideoTrack) onClearVideoTrack();
    }
    if (camToggleBtn) camToggleBtn.classList.remove('live-on');
    if (camBtnText) camBtnText.textContent = 'Camera';
  }

  function stopScreenShare() {
    if (screenStream) {
      screenStream.getTracks().forEach(function (t) { try { t.onended = null; t.stop(); } catch (_e) {} });
      screenStream = null;
    }
    if (screenShareBtn) {
      screenShareBtn.classList.remove('live-on');
      screenShareBtn.setAttribute('aria-pressed', 'false');
    }
    if (screenBtnText) screenBtnText.textContent = 'Chia sẻ';
    if (videoStream) {
      if (localVideo) { localVideo.srcObject = videoStream; localVideo.classList.remove('hidden'); }
      if (selfPlaceholder) selfPlaceholder.classList.add('hidden');
    } else {
      if (localVideo) { localVideo.srcObject = null; localVideo.classList.add('hidden'); }
      if (selfPlaceholder) selfPlaceholder.classList.remove('hidden');
      if (onClearVideoTrack) onClearVideoTrack();
    }
    if (onMediaChanged) onMediaChanged();
  }

  if (camToggleBtn) {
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
          if (localVideo) { localVideo.srcObject = stream; localVideo.classList.remove('hidden'); }
          if (selfPlaceholder) selfPlaceholder.classList.add('hidden');
          camToggleBtn.classList.add('live-on');
          if (camBtnText) camBtnText.textContent = 'Tắt cam';
          if (onMediaChanged) onMediaChanged();
        })
        .catch(function () { showAlert('Không thể mở camera.'); });
    });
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
          if (localVideo) { localVideo.srcObject = stream; localVideo.classList.remove('hidden'); }
          if (selfPlaceholder) selfPlaceholder.classList.add('hidden');
          screenShareBtn.classList.add('live-on');
          screenShareBtn.setAttribute('aria-pressed', 'true');
          if (screenBtnText) screenBtnText.textContent = 'Dừng chia sẻ';
          var vTrack = stream.getVideoTracks()[0];
          if (vTrack) vTrack.onended = function () { stopScreenShare(); };
          if (onMediaChanged) onMediaChanged();
        })
        .catch(function (err) {
          if (err && err.name !== 'NotAllowedError') {
            showAlert('Không thể bắt đầu chia sẻ màn hình.');
          }
        });
    });
  }

  return {
    setCloudAsrEnabled: function (v) { cloudAsrEnabled = !!v; },
    stopMic: stopMic,
    stopCam: stopCam,
    stopScreenShare: stopScreenShare,
    restartRecognition: restartRecognition,
    getStreams: function () { return { videoStream: screenStream || videoStream, audioStream: audioStream }; }
  };
};
