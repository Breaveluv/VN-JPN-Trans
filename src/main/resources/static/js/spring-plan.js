// JP-VN Translate (Spring Boot) · Quản lý Gói thời lượng, Đếm ngược phòng họp & Trợ lý song ngữ (F08)
window.createSpringPlanChatController = function (opts) {
  var roomRoot = opts.roomRoot;
  var roomCode = opts.roomCode;
  var roomHeaders = opts.roomHeaders;
  var showAlert = opts.showAlert;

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
  var timerId = setInterval(tickTimer, 1000);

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

  // --- F08: Trợ lý hỏi đáp & giải thích song ngữ ---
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
        headers: roomHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ question: q, focusSentence: focusedSentence })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (resp) {
          var res = resp.data || {};
          if (chatQuotaBadge && typeof res.remainingTurns === 'number') {
            chatQuotaBadge.textContent = 'Còn ' + res.remainingTurns + ' lượt';
          }
          var botDiv = document.createElement('div');
          botDiv.className = 'chat-msg bot';
          var viEl = document.createElement('div');
          viEl.textContent = res.answerVi || res.error || 'Không thể hỏi trợ lý lúc này.';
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

  return {
    markExpired: function () {
      meetingExpired = true;
      if (timeLimitModal) timeLimitModal.classList.remove('hidden');
    },
    setChatFocus: setChatFocus,
    stop: function () { clearInterval(timerId); }
  };
};
