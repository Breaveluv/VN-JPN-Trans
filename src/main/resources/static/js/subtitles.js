// JP-VN Translate · F01 (micro chunk 3.5s) + F02 (ASR) + F03 (JA<->VI) + F04 (WebSocket STOMP realtime)
(function () {
  var roomRoot = document.querySelector('.room');
  if (!roomRoot) return;

  var roomCode = roomRoot.getAttribute('data-room-code') || '';
  var selfIsJp = roomRoot.getAttribute('data-self-jp') === 'true';
  var selfLangCode = selfIsJp ? 'ja' : 'vi';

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
      stompSocket.send('CONNECT\naccept-version:1.2\nhost:' + window.location.host + '\n\n\0');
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
          stompSocket.send('SUBSCRIBE\nid:sub-room\ndestination:/topic/rooms/' + roomCode + '/subtitles\n\n\0');
        } else if (frame.indexOf('MESSAGE') === 0) {
          var bodyIdx = frame.indexOf('\n\n');
          if (bodyIdx !== -1) {
            var body = frame.slice(bodyIdx + 2);
            try {
              var payload = JSON.parse(body);
              renderSubtitleEvent(payload);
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

  connectStomp();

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
    setTimeout(function () { copyLabel.textContent = 'Sao chép'; }, 1800);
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

    var row = ev.utteranceId
      ? captionsList.querySelector('.cap-row[data-utterance-id="' + ev.utteranceId + '"]')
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
    scrollToBottomIfNeeded();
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text.trim(),
        speaker: 'Bạn',
        langHint: selfLangCode,
        provisional: !!provisional,
        utteranceId: utteranceId || genId()
      })
    })
      .then(function (r) { return r.ok ? r.json() : null; })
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
    form.append('speaker', 'Bạn');
    form.append('langHint', selfLangCode);
    form.append('utteranceId', genId());

    fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/audio', {
      method: 'POST',
      body: form
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        chunksSent++;
        updateChunkCount();
        if (data && data.fallbackToBrowserAsr) {
          cloudAsrEnabled = false;
          if (data.warning) {
            showAlert(data.warning);
          }
          if (audioStream && !recognition) {
            startBrowserSpeechRecognition();
            if (micStateLabel) micStateLabel.textContent = 'Đang nghe (' + (selfIsJp ? 'ja-JP' : 'vi-VN') + ')';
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
      recognition.lang = selfIsJp ? 'ja-JP' : 'vi-VN';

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
            speaker: 'Bạn',
            sourceLang: selfLangCode,
            targetLang: selfIsJp ? 'vi' : 'ja',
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
            speaker: 'Bạn',
            sourceLang: selfLangCode,
            targetLang: selfIsJp ? 'vi' : 'ja',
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
          startChunkRecording(stream);
          startBrowserSpeechRecognition();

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
      fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/daily')
        .then(function (r) { return r.json(); })
        .then(function (session) {
          if (!session || !session.enabled || !session.roomUrl) {
            if (dailyBtnText) dailyBtnText.textContent = 'Gọi video Daily';
            showAlert((session && session.message) || 'Chưa cấu hình DAILY_API_KEY.');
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
    stopDemoLoop();
    if (stompReconnectTimer) clearTimeout(stompReconnectTimer);
    if (stompSocket) { try { stompSocket.close(); } catch (e) {} }
  });
})();
