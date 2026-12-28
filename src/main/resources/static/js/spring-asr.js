// JP-VN Translate (Spring Boot) · Quản lý Micro, Whisper ASR, Web Speech API & Camera
window.createSpringAsrController = function (opts) {
  var roomCode = opts.roomCode;
  var SPEECH_LOCALE = opts.SPEECH_LOCALE;
  var roomHeaders = opts.roomHeaders;
  var getState = opts.getState;
  var setLangState = opts.setLangState;
  var genId = opts.genId;
  var nowTime = opts.nowTime;
  var showAlert = opts.showAlert;
  var clearAlert = opts.clearAlert;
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
  var langSwitchBtn = document.getElementById('langSwitchBtn');
  var langSwitchText = document.getElementById('langSwitchText');

  var camToggleBtn = document.getElementById('camToggleBtn');
  var camBtnText = document.getElementById('camBtnText');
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

  function updateChunkCount() {
    if (chunkCounter) chunkCounter.textContent = 'Đoạn audio: ' + chunksSent;
  }

  function startChunkRecording(stream) {
    if (typeof MediaRecorder === 'undefined') return;
    var mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '');

    function recordOneSlice() {
      if (!audioStream) return;
      try {
        mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      } catch (_) { return; }
      var parts = [];
      mediaRecorder.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) parts.push(ev.data); };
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
      if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
      if (audioStream) recordOneSlice();
    }, 3500);
  }

  function uploadAudioChunk(blob) {
    var st = getState();
    var form = new FormData();
    form.append('audio', blob, 'chunk-' + Date.now() + '.webm');
    form.append('speaker', st.displayName || 'Bạn');
    form.append('langHint', st.selfLangCode);
    form.append('targetLang', st.targetLangCode);
    form.append('tone', st.tone || 'polite');
    if (st.glossary) form.append('glossary', st.glossary);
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
          if (mediaRecorder && mediaRecorder.state === 'recording') try { mediaRecorder.stop(); } catch (_) {}
          mediaRecorder = null;
          if (data.warning) showAlert(data.warning);
          if (audioStream && !recognition) {
            startBrowserSpeechRecognition();
            var cur = getState();
            if (micStateLabel) micStateLabel.textContent = 'Đang nghe (' + (SPEECH_LOCALE[cur.selfLangCode] || 'vi-VN') + ')';
          }
        }
      })
      .catch(function () {});
  }

  function startBrowserSpeechRecognition() {
    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showAlert('Trình duyệt hiện tại không hỗ trợ Web Speech API. Hãy dùng Chrome/Edge hoặc cấu hình OPENAI_API_KEY hợp lệ.');
      return;
    }
    if (cloudAsrEnabled || recognition) return;
    try {
      var st = getState();
      recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = SPEECH_LOCALE[st.selfLangCode] || 'vi-VN';

      recognition.onstart = function () {
        if (micStateLabel) micStateLabel.textContent = 'Đang nghe (' + recognition.lang + ')';
      };

      recognition.onresult = function (event) {
        var interim = '';
        var finalText = '';
        for (var i = event.resultIndex; i < event.results.length; i++) {
          var res = event.results[i];
          if (res.isFinal) finalText += res[0].transcript;
          else interim += res[0].transcript;
        }
        var cur = getState();
        if (interim.trim()) {
          if (!activeUtteranceId) activeUtteranceId = genId();
          renderSubtitleEvent({
            utteranceId: activeUtteranceId,
            speaker: cur.displayName || 'Bạn',
            sourceLang: cur.selfLangCode,
            targetLang: cur.targetLangCode,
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
            speaker: cur.displayName || 'Bạn',
            sourceLang: cur.selfLangCode,
            targetLang: cur.targetLangCode,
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
              try { current.start(); } catch (_) {}
            }
          }, 250);
        }
      };

      recognition.start();
    } catch (_) {
      recognition = null;
    }
  }

  function restartRecognition() {
    if (!recognition) return;
    var oldRec = recognition;
    recognition = null;
    try { oldRec.stop(); } catch (_) {}
    setTimeout(function () { if (audioStream) startBrowserSpeechRecognition(); }, 250);
  }

  if (langSwitchBtn) {
    langSwitchBtn.addEventListener('click', function () {
      var st = getState();
      var nextIsJp = !st.selfIsJp;
      if (setLangState) setLangState(nextIsJp ? 'ja' : 'vi', nextIsJp);
      if (langSwitchText) langSwitchText.textContent = 'Nghe: ' + (nextIsJp ? '日本語' : 'Tiếng Việt');
      restartRecognition();
      if (audioStream && micStateLabel) {
        micStateLabel.textContent = 'Đang nghe (' + (nextIsJp ? 'ja-JP' : 'vi-VN') + ')';
      }
    });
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

  function stopMic() {
    if (chunkInterval) { clearInterval(chunkInterval); chunkInterval = null; }
    if (mediaRecorder && mediaRecorder.state === 'recording') try { mediaRecorder.stop(); } catch (_) {}
    mediaRecorder = null;
    if (recognition) { var rec = recognition; recognition = null; try { rec.stop(); } catch (_) {} }
    activeUtteranceId = null;
    if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = null; }
    if (audioCtx) { audioCtx.close().catch(function () {}); audioCtx = null; analyser = null; }
    if (audioStream) { audioStream.getTracks().forEach(function (t) { t.stop(); }); audioStream = null; }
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

  if (micToggleBtn) {
    micToggleBtn.addEventListener('click', function () {
      clearAlert();
      if (audioStream) { stopMic(); return; }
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
          if (cloudAsrEnabled) startChunkRecording(stream);
          else startBrowserSpeechRecognition();
          if (onMediaChanged) onMediaChanged();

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

  function stopCam() {
    if (videoStream) { videoStream.getTracks().forEach(function (t) { t.stop(); }); videoStream = null; }
    if (onClearVideoTrack) onClearVideoTrack();
    if (localVideo) { localVideo.srcObject = null; localVideo.classList.add('hidden'); }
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
      if (videoStream) { stopCam(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showAlert('Trình duyệt không hỗ trợ camera.');
        return;
      }
      var savedCam = localStorage.getItem('jpvn.camDeviceId') || '';
      var videoConstraint = savedCam ? { deviceId: { ideal: savedCam } } : true;
      navigator.mediaDevices.getUserMedia({ video: videoConstraint })
        .then(function (stream) {
          videoStream = stream;
          if (localVideo) { localVideo.srcObject = stream; localVideo.classList.remove('hidden'); }
          if (selfPlaceholder) selfPlaceholder.classList.add('hidden');
          camToggleBtn.classList.add('live-on');
          camToggleBtn.setAttribute('aria-pressed', 'true');
          if (camBtnText) camBtnText.textContent = 'Tắt camera';
          if (onMediaChanged) onMediaChanged();
        })
        .catch(function () {
          showAlert('Không thể mở camera. Kiểm tra thiết bị hoặc quyền camera của trình duyệt.');
        });
    });
  }

  return {
    setCloudAsrEnabled: function (v) { cloudAsrEnabled = !!v; },
    stopMic: stopMic,
    stopCam: stopCam,
    restartRecognition: restartRecognition,
    getStreams: function () { return { videoStream: videoStream, audioStream: audioStream }; }
  };
};
