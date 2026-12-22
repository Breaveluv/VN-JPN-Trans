// Kiểm tra Micro & Camera trước khi vào phòng và lưu thiết bị đã chọn vào localStorage
(function () {
  var startBtn = document.getElementById('startDeviceCheckBtn');
  var stopBtn = document.getElementById('stopDeviceCheckBtn');
  var statusEl = document.getElementById('deviceCheckStatus');
  var alertEl = document.getElementById('deviceCheckAlert');
  var micSelect = document.getElementById('micDeviceSelect');
  var camSelect = document.getElementById('camDeviceSelect');
  var videoEl = document.getElementById('checkVideo');
  var videoPlaceholder = document.getElementById('checkVideoPlaceholder');
  var micLevelFill = document.getElementById('micLevelFill');
  var micLevelText = document.getElementById('micLevelText');

  if (!startBtn) return;

  var stream = null;
  var audioCtx = null;
  var analyser = null;
  var rafId = null;

  function showAlert(msg) {
    if (!alertEl) return;
    alertEl.textContent = msg;
    alertEl.classList.remove('hidden');
  }

  function clearAlert() {
    if (!alertEl) return;
    alertEl.classList.add('hidden');
    alertEl.textContent = '';
  }

  function setStatus(text, ok) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.classList.toggle('ok', !!ok);
  }

  function populateDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return Promise.resolve();
    var savedMic = localStorage.getItem('jpvn.micDeviceId') || '';
    var savedCam = localStorage.getItem('jpvn.camDeviceId') || '';

    return navigator.mediaDevices.enumerateDevices().then(function (devices) {
      var mics = devices.filter(function (d) { return d.kind === 'audioinput'; });
      var cams = devices.filter(function (d) { return d.kind === 'videoinput'; });

      micSelect.innerHTML = '';
      if (mics.length === 0) {
        micSelect.innerHTML = '<option value="">Không tìm thấy micro</option>';
      } else {
        mics.forEach(function (d, idx) {
          var opt = document.createElement('option');
          opt.value = d.deviceId;
          opt.textContent = d.label || ('Micro #' + (idx + 1));
          if (d.deviceId === savedMic) opt.selected = true;
          micSelect.appendChild(opt);
        });
      }

      camSelect.innerHTML = '';
      if (cams.length === 0) {
        camSelect.innerHTML = '<option value="">Không tìm thấy camera</option>';
      } else {
        cams.forEach(function (d, idx) {
          var opt = document.createElement('option');
          opt.value = d.deviceId;
          opt.textContent = d.label || ('Camera #' + (idx + 1));
          if (d.deviceId === savedCam) opt.selected = true;
          camSelect.appendChild(opt);
        });
      }
    });
  }

  function stopCheck() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (audioCtx) { audioCtx.close().catch(function () {}); audioCtx = null; analyser = null; }
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
      videoEl.classList.add('hidden');
    }
    if (videoPlaceholder) videoPlaceholder.classList.remove('hidden');
    if (micLevelFill) micLevelFill.style.width = '0%';
    if (micLevelText) micLevelText.textContent = '0%';
    startBtn.classList.remove('hidden');
    stopBtn.classList.add('hidden');
  }

  function animateMeter() {
    if (!analyser) return;
    var data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(data);
    var sum = 0;
    for (var i = 0; i < data.length; i++) {
      var v = (data[i] - 128) / 128;
      sum += v * v;
    }
    var rms = Math.sqrt(sum / data.length);
    var pct = Math.min(100, Math.round(rms * 350));
    if (micLevelFill) micLevelFill.style.width = pct + '%';
    if (micLevelText) micLevelText.textContent = pct + '%';
    if (pct > 8) {
      setStatus('Micro & Camera hoạt động tốt ✓', true);
    }
    rafId = requestAnimationFrame(animateMeter);
  }

  function startCheck() {
    clearAlert();
    stopCheck();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showAlert('Trình duyệt không hỗ trợ truy cập Micro/Camera.');
      return;
    }

    var micId = micSelect.value || localStorage.getItem('jpvn.micDeviceId') || '';
    var camId = camSelect.value || localStorage.getItem('jpvn.camDeviceId') || '';

    var constraints = {
      audio: micId ? { deviceId: { ideal: micId } } : true,
      video: camId ? { deviceId: { ideal: camId } } : true
    };

    setStatus('Đang xin quyền Micro & Camera…', false);

    navigator.mediaDevices.getUserMedia(constraints)
      .catch(function () {
        // Thử chỉ lấy micro (ưu tiên thiết bị đã chọn, nếu rút ra tự fallback sang mặc định)
        return navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: { ideal: micId } } : true })
          .catch(function () { return navigator.mediaDevices.getUserMedia({ audio: true }); });
      })
      .then(function (mediaStream) {
        stream = mediaStream;
        var hasVideo = stream.getVideoTracks().length > 0;

        if (hasVideo && videoEl) {
          videoEl.srcObject = stream;
          videoEl.classList.remove('hidden');
          if (videoPlaceholder) videoPlaceholder.classList.add('hidden');
        } else {
          showAlert('Micro đã sẵn sàng, nhưng không tìm thấy camera (hoặc camera đang bận).');
        }

        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx && stream.getAudioTracks().length > 0) {
          audioCtx = new AudioCtx();
          var src = audioCtx.createMediaStreamSource(stream);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          animateMeter();
        }

        populateDevices().then(function () {
          if (micSelect.value) localStorage.setItem('jpvn.micDeviceId', micSelect.value);
          if (camSelect.value) localStorage.setItem('jpvn.camDeviceId', camSelect.value);
        });

        setStatus(hasVideo ? 'Đã kết nối — Hãy thử nói vào micro' : 'Micro sẵn sàng (không có cam)', true);
        startBtn.classList.add('hidden');
        stopBtn.classList.remove('hidden');
      })
      .catch(function () {
        setStatus('Bị chặn quyền truy cập', false);
        showAlert('Không thể mở Micro hoặc Camera. Hãy cấp quyền trong biểu tượng ổ khóa trên thanh địa chỉ.');
      });
  }

  startBtn.addEventListener('click', startCheck);
  stopBtn.addEventListener('click', function () {
    stopCheck();
    setStatus('Đã dừng kiểm tra', false);
  });

  micSelect.addEventListener('change', function () {
    localStorage.setItem('jpvn.micDeviceId', micSelect.value);
    if (stream) startCheck();
  });

  camSelect.addEventListener('change', function () {
    localStorage.setItem('jpvn.camDeviceId', camSelect.value);
    if (stream) startCheck();
  });

  populateDevices();
  window.addEventListener('beforeunload', stopCheck);
})();
