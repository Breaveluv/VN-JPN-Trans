// JP-VN Translate · Quản lý Trợ lý song ngữ (F08), Biên bản AI (F16) và Thư viện Glossary trong phòng
window.createRoomChatController = function (opts) {
  var roomCode = opts.roomCode;
  var roomHeaders = opts.roomHeaders;
  var showAlert = opts.showAlert;
  var escapeHtml = opts.escapeHtml;

  // --- Thư viện Glossary trong phòng ---
  var roomGlossaryMap = {};
  var roomGlossaryNames = {};
  var roomGlossarySelect = document.getElementById('roomGlossarySelect');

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

  function getActiveGlossary() {
    return (roomGlossarySelect && roomGlossarySelect.value) ? (roomGlossaryMap[roomGlossarySelect.value] || '') : '';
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

  // --- F08: Trợ lý giải thích song ngữ ---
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
  var focusedSentence = '';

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

  function setRemainingTurns(n) {
    if (chatQuotaBadge && typeof n === 'number') {
      chatQuotaBadge.textContent = 'Còn ' + n + ' lượt';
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
          setRemainingTurns(res.remainingTurns);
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

  // --- F16: Biên bản cuộc họp AI (Tóm tắt + Quyết định + Action Items) ---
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

  return {
    setChatFocus: setChatFocus,
    setRemainingTurns: setRemainingTurns,
    getActiveGlossary: getActiveGlossary,
    quickSaveToGlossary: quickSaveToGlossary
  };
};
