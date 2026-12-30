// JP-VN Translate · Quản lý hiển thị phụ đề song ngữ đa ngôn ngữ, gửi câu nhanh và chế độ phụ đề mẫu
window.createRoomCaptionsController = function (opts) {
  var roomCode = opts.roomCode;
  var clientId = opts.clientId;
  var LANG_INFO = opts.LANG_INFO;
  var roomHeaders = opts.roomHeaders;
  var getState = opts.getState; // { displayName, partnerDisplayName, selfLangCode, targetLangCode, selfIsJp, tone, glossary }
  var genId = opts.genId;
  var nowTime = opts.nowTime;
  var escapeHtml = opts.escapeHtml;
  var updateLatency = opts.updateLatency;
  var showAlert = opts.showAlert;
  var onExpired = opts.onExpired;
  var onSpeak = opts.onSpeak;
  var onSaveGlossary = opts.onSaveGlossary;
  var onFocusSentence = opts.onFocusSentence;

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
  var quickSendForm = document.getElementById('quickSendForm');
  var quickTextInput = document.getElementById('quickTextInput');
  var quickSendBtn = document.getElementById('quickSendBtn');
  var demoToggleBtn = document.getElementById('demoToggleBtn');
  var demoBtnText = document.getElementById('demoBtnText');
  var clearCaptionsBtn = document.getElementById('clearCaptionsBtn');
  var correctModal = document.getElementById('correctCaptionModal');
  var correctForm = document.getElementById('correctCaptionForm');
  var correctLangPair = document.getElementById('correctLangPair');
  var correctOrigInput = document.getElementById('correctOrigInput');
  var correctTargetInput = document.getElementById('correctTargetInput');
  var correctNoteInput = document.getElementById('correctNoteInput');
  var closeCorrectModalBtn = document.getElementById('closeCorrectModalBtn');
  var cancelCorrectCaptionBtn = document.getElementById('cancelCorrectCaptionBtn');
  var pendingCorrection = null;

  var LOCAL_MEM_KEY = 'jpvn.localMemory';
  function loadLocalMemory() {
    try {
      var raw = localStorage.getItem(LOCAL_MEM_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
    } catch (_e) {
      return [];
    }
  }
  function saveLocalMemoryItem(item) {
    try {
      var list = loadLocalMemory().filter(function (m) {
        return !(m.sourceText === item.sourceText && m.sourceLang === item.sourceLang && m.targetLang === item.targetLang && (m.tone || 'polite') === (item.tone || 'polite'));
      });
      list.unshift(item);
      localStorage.setItem(LOCAL_MEM_KEY, JSON.stringify(list.slice(0, 30)));
    } catch (_e) {}
  }
  function removeLocalMemoryItem(item) {
    try {
      var list = loadLocalMemory().filter(function (m) {
        return !(m.sourceText === item.sourceText && m.sourceLang === item.sourceLang && m.targetLang === item.targetLang && (m.tone || 'polite') === (item.tone || 'polite'));
      });
      localStorage.setItem(LOCAL_MEM_KEY, JSON.stringify(list));
    } catch (_e) {}
  }

  function closeCorrectModal() {
    pendingCorrection = null;
    if (correctModal) correctModal.classList.add('hidden');
  }
  function openCorrectModal(info) {
    if (!correctModal || !correctOrigInput || !correctTargetInput) return;
    pendingCorrection = info;
    if (correctLangPair) {
      correctLangPair.textContent = (info.sourceLang || 'vi').toUpperCase() + ' → ' + (info.targetLang || 'ja').toUpperCase();
    }
    correctOrigInput.value = info.originalText || '';
    correctTargetInput.value = info.translatedText || '';
    if (correctNoteInput) correctNoteInput.value = '';
    correctModal.classList.remove('hidden');
    correctTargetInput.focus();
  }
  if (closeCorrectModalBtn) closeCorrectModalBtn.addEventListener('click', closeCorrectModal);
  if (cancelCorrectCaptionBtn) cancelCorrectCaptionBtn.addEventListener('click', closeCorrectModal);
  if (correctModal) {
    correctModal.addEventListener('click', function (e) { if (e.target === correctModal) closeCorrectModal(); });
  }
  if (correctForm) {
    correctForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!pendingCorrection) return;
      var corrected = (correctTargetInput.value || '').trim();
      if (!corrected) { correctTargetInput.focus(); return; }
      var targetInfo = pendingCorrection;
      var saveBtn = document.getElementById('saveCorrectCaptionBtn');
      var note = (correctNoteInput ? correctNoteInput.value : '').trim();
      var item = {
        sourceLang: targetInfo.sourceLang || 'vi',
        targetLang: targetInfo.targetLang || 'ja',
        tone: targetInfo.tone || 'polite',
        sourceText: targetInfo.originalText || '',
        correctedText: corrected,
        contextNote: note
      };
      if (saveBtn) saveBtn.disabled = true;
      fetch('/api/me/memory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(item)
      })
        .then(function (r) {
          return r.json().catch(function () { return null; }).then(function (data) {
            return { ok: r.ok, status: r.status, data: data };
          });
        })
        .then(function (res) {
          if (res.ok) {
            if (targetInfo.textEl) targetInfo.textEl.textContent = corrected;
            removeLocalMemoryItem(item);
            closeCorrectModal();
            if (showAlert) showAlert('Đã lưu vào Bộ nhớ dịch — AI sẽ ưu tiên áp dụng cách hiểu này cho các câu tiếp theo.');
            return;
          }
          if (res.status === 401) {
            if (targetInfo.textEl) targetInfo.textEl.textContent = corrected;
            saveLocalMemoryItem(item);
            closeCorrectModal();
            if (showAlert) showAlert('Đã lưu tạm cho phiên họp này (đăng nhập tài khoản để lưu vĩnh viễn và xuất file huấn luyện).');
            return;
          }
          if (showAlert) {
            showAlert((res.data && res.data.error) || 'Không thể lưu chỉnh sửa. Vui lòng kiểm tra lại nội dung.');
          }
        })
        .catch(function () {
          if (targetInfo.textEl) targetInfo.textEl.textContent = corrected;
          saveLocalMemoryItem(item);
          closeCorrectModal();
          if (showAlert) showAlert('Không thể kết nối máy chủ — đã lưu tạm bản chỉnh sửa cho phiên họp này.');
        })
        .finally(function () {
          if (saveBtn) saveBtn.disabled = false;
        });
    });
  }

  var spokenUtteranceIds = {};
  var finalizedUtteranceIds = {};
  var demoIndex = 0;
  var demoEnabled = false;
  var demoTimer = null;
  var pendingTimeout = null;
  var autoScroll = true;

  function applyShowOrig() {
    if (captionsWrap && showOrig) captionsWrap.classList.toggle('hide-orig', !showOrig.checked);
  }
  if (showOrig) {
    showOrig.addEventListener('change', applyShowOrig);
    applyShowOrig();
  }

  if (captionsScroll) {
    captionsScroll.addEventListener('scroll', function () {
      var nearBottom = captionsScroll.scrollHeight - captionsScroll.scrollTop - captionsScroll.clientHeight < 36;
      autoScroll = nearBottom;
      if (scrollLatestBtn) scrollLatestBtn.classList.toggle('hidden', autoScroll);
    });
  }
  if (scrollLatestBtn) {
    scrollLatestBtn.addEventListener('click', function () {
      autoScroll = true;
      if (captionsScroll) captionsScroll.scrollTop = captionsScroll.scrollHeight;
      scrollLatestBtn.classList.add('hidden');
    });
  }

  function renderSubtitleEvent(ev) {
    if (!ev || !captionsList) return;
    if (ev.provisional && ev.utteranceId && finalizedUtteranceIds[ev.utteranceId]) return;
    if (!ev.provisional && ev.utteranceId) finalizedUtteranceIds[ev.utteranceId] = true;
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

    var st = getState();
    row.className = 'cap-row' + (ev.provisional ? ' provisional' : '');
    var isRemoteSpeaker = Boolean(ev.senderId && ev.senderId !== clientId);
    var displayTargetLang = ev.targetLang || 'ja';
    var displayTranslated = ev.translatedText || '';
    if (ev.translations && typeof ev.translations === 'object') {
      if (isRemoteSpeaker && ev.sourceLang !== st.selfLangCode && ev.translations[st.selfLangCode]) {
        displayTargetLang = st.selfLangCode;
        displayTranslated = ev.translations[st.selfLangCode];
      } else if (ev.translations[st.targetLangCode]) {
        displayTargetLang = st.targetLangCode;
        displayTranslated = ev.translations[st.targetLangCode];
      }
    }
    var origIsJp = ev.sourceLang === 'ja';
    var transIsJp = displayTargetLang === 'ja';
    var timeLabel = ev.time || nowTime();
    var latSec = ev.latencyMs ? (ev.latencyMs / 1000) : null;
    if (latSec !== null && updateLatency) updateLatency(latSec);

    var speakerLabel = ev.senderId
      ? (ev.senderId === clientId ? (st.displayName || 'Bạn') : (ev.speaker || st.partnerDisplayName || 'Đối phương'))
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
      (!ev.provisional
        ? '<span style="display:inline-flex;gap:5px;align-items:center">' +
            '<button type="button" class="cap-correct-btn" style="background:none;border:1px solid var(--line);color:var(--paper-2);border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer" title="Sửa lại bản dịch đúng ý để AI học ngay">Sửa nghĩa</button>' +
            '<button type="button" class="cap-gloss-btn" style="background:none;border:1px solid var(--line);color:var(--amber);border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer" title="Lưu nhanh cụm từ vào Thư viện Glossary">+Glossary</button>' +
          '</span>'
        : '') +
      '</div>' +
      '<div class="cap-text' + (transIsJp ? ' jp' : '') + '"></div>';
    var transTextEl = transCell.querySelector('.cap-text');
    transTextEl.textContent = displayTranslated;
    var correctBtn = transCell.querySelector('.cap-correct-btn');
    if (correctBtn) {
      correctBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openCorrectModal({
          sourceLang: ev.sourceLang || st.selfLangCode,
          targetLang: displayTargetLang,
          tone: st.tone || 'polite',
          originalText: ev.originalText || '',
          translatedText: transTextEl.textContent || '',
          textEl: transTextEl
        });
      });
    }
    var glossBtn = transCell.querySelector('.cap-gloss-btn');
    if (glossBtn) {
      glossBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (onSaveGlossary) onSaveGlossary(ev.originalText || '', transTextEl.textContent || displayTranslated);
      });
    }

    row.innerHTML = '';
    row.appendChild(origCell);
    row.appendChild(transCell);
    row.title = 'Bấm để hỏi trợ lý song ngữ về câu này (F08)';
    row.onclick = function () { if (onFocusSentence) onFocusSentence(ev.originalText || ''); };
    if (autoScroll && captionsScroll) captionsScroll.scrollTop = captionsScroll.scrollHeight;

    if (!ev.provisional && ev.utteranceId && !spokenUtteranceIds[ev.utteranceId]) {
      spokenUtteranceIds[ev.utteranceId] = true;
      if (onSpeak) onSpeak(displayTranslated, displayTargetLang);
    }
  }

  function sendUtterance(text, provisional, utteranceId) {
    if (!text || !text.trim()) return Promise.resolve();
    var st = getState();
    return fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/utterance', {
      method: 'POST',
      headers: roomHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        text: text.trim(),
        speaker: st.displayName || 'Bạn',
        senderId: clientId,
        langHint: st.selfLangCode,
        targetLang: st.targetLangCode,
        tone: st.tone || 'polite',
        glossary: st.glossary || '',
        memory: loadLocalMemory(),
        provisional: !!provisional,
        utteranceId: utteranceId || genId()
      })
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (data) {
          if (!r.ok && data && data.error) {
            showAlert(data.error);
            if (r.status === 403 && data.expired && onExpired) onExpired();
            return null;
          }
          return data;
        });
      })
      .then(function (ev) { if (ev && ev.utteranceId) renderSubtitleEvent(ev); })
      .catch(function () {});
  }

  if (quickSendForm && quickTextInput) {
    quickSendForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = quickTextInput.value.trim();
      if (!text) return;
      quickTextInput.value = '';
      if (quickSendBtn) quickSendBtn.disabled = true;
      sendUtterance(text, false, genId()).finally(function () {
        if (quickSendBtn) quickSendBtn.disabled = false;
        quickTextInput.focus();
      });
    });
  }

  function stepDemo() {
    if (!demoEnabled) return;
    var pair = DEMO_PAIRS[demoIndex % DEMO_PAIRS.length];
    demoIndex++;
    var id = genId();
    var st = getState();
    var origFull = st.selfIsJp ? pair.jp : pair.vi;
    var transFull = st.selfIsJp ? pair.vi : pair.jp;
    renderSubtitleEvent({
      utteranceId: id, speaker: pair.speaker,
      sourceLang: st.selfIsJp ? 'ja' : 'vi', targetLang: st.selfIsJp ? 'vi' : 'ja',
      originalText: origFull.slice(0, Math.ceil(origFull.length * 0.55)) + '…',
      translatedText: transFull.slice(0, Math.ceil(transFull.length * 0.55)) + '…',
      provisional: true, latencyMs: 900, time: nowTime()
    });
    pendingTimeout = setTimeout(function () {
      renderSubtitleEvent({
        utteranceId: id, speaker: pair.speaker,
        sourceLang: st.selfIsJp ? 'ja' : 'vi', targetLang: st.selfIsJp ? 'vi' : 'ja',
        originalText: origFull, translatedText: transFull,
        provisional: false, latencyMs: Math.round(pair.latency * 1000), time: nowTime()
      });
    }, 1200);
  }

  if (demoToggleBtn) {
    demoToggleBtn.addEventListener('click', function () {
      demoEnabled = !demoEnabled;
      demoToggleBtn.classList.toggle('active', demoEnabled);
      if (demoBtnText) demoBtnText.textContent = demoEnabled ? 'Phụ đề mẫu: Bật' : 'Phụ đề mẫu: Tắt';
      if (demoEnabled) {
        stepDemo();
        demoTimer = setInterval(stepDemo, 4200);
      } else {
        if (demoTimer) clearInterval(demoTimer);
        if (pendingTimeout) clearTimeout(pendingTimeout);
      }
    });
  }

  if (clearCaptionsBtn && captionsList) {
    clearCaptionsBtn.addEventListener('click', function () {
      captionsList.innerHTML = '<div class="cap-empty">Đã xóa phụ đề.</div>';
    });
  }

  return {
    renderSubtitleEvent: renderSubtitleEvent,
    sendUtterance: sendUtterance,
    markSpoken: function (id) { if (id) spokenUtteranceIds[id] = true; }
  };
};
