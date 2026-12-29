// JP-VN Translate · Quản lý gói (Free/Pro/Business), đồng hồ đếm ngược và gia hạn thời gian phòng
window.createRoomPlanController = function (opts) {
  var roomCode = opts.roomCode;
  var roomHeaders = opts.roomHeaders;
  var showAlert = opts.showAlert;
  var clearAlert = opts.clearAlert;
  var onExpire = opts.onExpire;
  var onLeave = opts.onLeave;

  var headerPlanBtn = document.getElementById('headerPlanBtn');
  var upgradeInRoomBtn = document.getElementById('upgradeInRoomBtn');
  var meetingTimerBadge = document.getElementById('meetingTimerBadge');
  var meetingTimerValue = document.getElementById('meetingTimerValue');
  var timeLimitModal = document.getElementById('timeLimitModal');
  var timeLimitDesc = document.getElementById('timeLimitDesc');
  var timeLimitUpgradeBtn = document.getElementById('timeLimitUpgradeBtn');
  var timeLimitLeaveBtn = document.getElementById('timeLimitLeaveBtn');
  var planModal = document.getElementById('planModal');
  var closePlanModalBtn = document.getElementById('closePlanModalBtn');
  var planModalNote = document.getElementById('planModalNote');
  var roomVietqrBox = document.getElementById('roomVietqrBox');
  var roomVietqrImg = document.getElementById('roomVietqrImg');
  var roomVietqrInfo = document.getElementById('roomVietqrInfo');
  var roomVietqrStatus = document.getElementById('roomVietqrStatus');
  var roomVietqrDemoBtn = document.getElementById('roomVietqrDemoBtn');
  var roomVietqrCancelBtn = document.getElementById('roomVietqrCancelBtn');
  var activeOrderId = '';
  var activeOrderPlan = '';
  var orderPollTimer = null;

  var PLANS = {
    free: { name: 'Free', maxMinutes: 15, badge: 'Gói Free (15 phút)', cls: '' },
    pro: { name: 'Pro', maxMinutes: 60, badge: 'Gói Pro (60 phút)', cls: 'pro' },
    business: { name: 'Business', maxMinutes: 240, badge: 'Gói Business (4 giờ)', cls: 'business' }
  };

  var roomPlan = (localStorage.getItem('jpvn.userPlan') || 'free').toLowerCase();
  if (!PLANS[roomPlan]) roomPlan = 'free';
  var roomCreatedAt = Date.now();
  var roomDurationMinutes = PLANS[roomPlan].maxMinutes;
  var clockOffsetMs = 0;
  var meetingTimerId = null;
  var meetingExpired = false;
  var twoMinWarnShown = false;

  function renderBadges() {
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

  function tick() {
    var endAt = roomCreatedAt + roomDurationMinutes * 60 * 1000;
    var serverNowApprox = Date.now() + clockOffsetMs;
    var remSec = Math.max(0, Math.ceil((endAt - serverNowApprox) / 1000));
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
      markExpired();
    } else if (remSec > 0 && meetingExpired) {
      meetingExpired = false;
      if (timeLimitModal) timeLimitModal.classList.add('hidden');
    }
  }

  function markExpired() {
    meetingExpired = true;
    if (onExpire) onExpire();
    if (timeLimitDesc) {
      timeLimitDesc.textContent = 'Phòng ' + roomCode + ' đã hết giới hạn ' + roomDurationMinutes + ' phút của gói ' + (PLANS[roomPlan] ? PLANS[roomPlan].name : 'Free') + '. Nâng cấp gói để gia hạn thêm thời gian ngay lập tức!';
    }
    if (timeLimitModal) timeLimitModal.classList.remove('hidden');
  }

  function start() {
    renderBadges();
    tick();
    if (meetingTimerId) clearInterval(meetingTimerId);
    meetingTimerId = setInterval(tick, 1000);
  }

  function syncFromServer(data) {
    if (!data) return;
    if (typeof data.serverNow === 'number' && data.serverNow > 0) {
      clockOffsetMs = data.serverNow - Date.now();
    }
    if (data.createdAt) roomCreatedAt = data.createdAt;
    if (data.plan && PLANS[data.plan]) roomPlan = data.plan;
    if (data.durationLimitMinutes) roomDurationMinutes = Number(data.durationLimitMinutes);
    meetingExpired = false;
    twoMinWarnShown = false;
    if (timeLimitModal) timeLimitModal.classList.add('hidden');
    start();
  }

  function stopOrderPolling() {
    if (orderPollTimer) { clearInterval(orderPollTimer); orderPollTimer = null; }
    activeOrderId = '';
    activeOrderPlan = '';
    if (roomVietqrBox) roomVietqrBox.classList.add('hidden');
  }

  function applyRoomUpgrade(chosen) {
    var info = PLANS[chosen] || PLANS.pro;
    return fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/upgrade', {
      method: 'POST',
      headers: roomHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ plan: chosen, durationLimitMinutes: info.maxMinutes })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); });
  }

  function startInRoomVietQr(chosen) {
    if (planModalNote) planModalNote.textContent = 'Đang tạo mã VietQR thanh toán cho gói ' + PLANS[chosen].name + '…';
    fetch('/api/billing/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: chosen })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok || !res.data || !res.data.order) {
          if (planModalNote) planModalNote.textContent = (res.data && res.data.error) || 'Không thể tạo mã VietQR lúc này.';
          return;
        }
        var o = res.data.order;
        activeOrderId = o.orderId;
        activeOrderPlan = o.plan || chosen;
        if (roomVietqrImg) roomVietqrImg.src = o.qrUrl;
        if (roomVietqrInfo) {
          roomVietqrInfo.textContent = 'Số tiền: ' + Number(o.amount || 0).toLocaleString('vi-VN') + 'đ · Nội dung CK: ' + o.transferNote;
        }
        if (roomVietqrStatus) {
          roomVietqrStatus.textContent = '⏳ Đang chờ xác nhận chuyển khoản (tự kiểm tra mỗi 4 giây)…';
        }
        if (roomVietqrBox) roomVietqrBox.classList.remove('hidden');
        if (planModalNote) planModalNote.textContent = 'Quét mã VietQR bên dưới để gia hạn trực tiếp phiên họp này.';

        if (orderPollTimer) clearInterval(orderPollTimer);
        orderPollTimer = setInterval(function () {
          if (!activeOrderId) return;
          fetch('/api/billing/status?orderId=' + encodeURIComponent(activeOrderId))
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (st) {
              if (!st || st.status !== 'paid') return;
              var paidPlan = st.plan || activeOrderPlan || chosen;
              stopOrderPolling();
              applyRoomUpgrade(paidPlan).then(function (upRes) {
                var d = upRes.data || {};
                if (upRes.ok && d.ok) {
                  localStorage.setItem('jpvn.userPlan', d.plan || paidPlan);
                  syncFromServer(d);
                  clearAlert();
                  if (planModalNote) planModalNote.textContent = '✓ Thanh toán thành công! Đã gia hạn phòng lên gói ' + PLANS[roomPlan].name + ' (' + roomDurationMinutes + ' phút).';
                  setTimeout(function () { if (planModal) planModal.classList.add('hidden'); }, 900);
                } else if (planModalNote) {
                  planModalNote.textContent = d.error || 'Đã nhận thanh toán nhưng không thể gia hạn phòng.';
                }
              }).catch(function () {});
            })
            .catch(function () {});
        }, 4000);
      })
      .catch(function () {
        if (planModalNote) planModalNote.textContent = 'Không thể kết nối cổng thanh toán VietQR.';
      });
  }

  function openPlanModal() {
    stopOrderPolling();
    renderBadges();
    if (planModal) planModal.classList.remove('hidden');
  }

  if (roomVietqrCancelBtn) roomVietqrCancelBtn.addEventListener('click', stopOrderPolling);
  if (roomVietqrDemoBtn) {
    roomVietqrDemoBtn.addEventListener('click', function () {
      if (!activeOrderId) return;
      fetch('/api/billing/confirm-demo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId: activeOrderId })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (roomVietqrStatus) roomVietqrStatus.textContent = (res.data && res.data.error) || 'Không thể xác nhận demo.';
            return;
          }
          var paidPlan = (res.data && res.data.plan) || activeOrderPlan || 'pro';
          stopOrderPolling();
          applyRoomUpgrade(paidPlan).then(function (upRes) {
            if (upRes.ok && upRes.data && upRes.data.ok) {
              localStorage.setItem('jpvn.userPlan', upRes.data.plan || paidPlan);
              syncFromServer(upRes.data);
              clearAlert();
              if (planModalNote) planModalNote.textContent = '✓ Đã gia hạn phòng lên gói ' + PLANS[roomPlan].name + '!';
              setTimeout(function () { if (planModal) planModal.classList.add('hidden'); }, 700);
            }
          });
        })
        .catch(function () {});
    });
  }

  if (headerPlanBtn) headerPlanBtn.addEventListener('click', openPlanModal);
  if (upgradeInRoomBtn) upgradeInRoomBtn.addEventListener('click', openPlanModal);
  if (timeLimitUpgradeBtn) timeLimitUpgradeBtn.addEventListener('click', function () {
    if (timeLimitModal) timeLimitModal.classList.add('hidden');
    openPlanModal();
  });
  if (timeLimitLeaveBtn) timeLimitLeaveBtn.addEventListener('click', function () {
    if (onLeave) onLeave();
  });
  if (closePlanModalBtn) closePlanModalBtn.addEventListener('click', function () {
    stopOrderPolling();
    if (planModal) planModal.classList.add('hidden');
    if (meetingExpired && timeLimitModal) timeLimitModal.classList.remove('hidden');
  });
  if (planModal) {
    planModal.addEventListener('click', function (e) {
      if (e.target === planModal) {
        stopOrderPolling();
        planModal.classList.add('hidden');
        if (meetingExpired && timeLimitModal) timeLimitModal.classList.remove('hidden');
      }
    });
  }

  document.querySelectorAll('#planModal .choose-plan-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var chosen = btn.getAttribute('data-plan') || 'pro';
      applyRoomUpgrade(chosen)
        .then(function (res) {
          var d = res.data || {};
          if (res.status === 402 && d.requirePayment) {
            startInRoomVietQr(chosen);
            return;
          }
          if (!res.ok || !d.ok) {
            if (planModalNote) planModalNote.textContent = d.error || 'Vui lòng đăng nhập tài khoản ở trang chủ để nâng cấp gói.';
            return;
          }
          localStorage.setItem('jpvn.userPlan', d.plan || chosen);
          syncFromServer(d);
          clearAlert();
          if (planModalNote) planModalNote.textContent = '✓ Đã nâng cấp phòng lên gói ' + PLANS[roomPlan].name + ' (' + roomDurationMinutes + ' phút)!';
          setTimeout(function () { if (planModal) planModal.classList.add('hidden'); }, 650);
        })
        .catch(function () { showAlert('Không thể cập nhật gói lúc này.'); });
    });
  });

  start();
  return {
    syncFromServer: syncFromServer,
    markExpired: markExpired,
    stop: function () {
      stopOrderPolling();
      if (meetingTimerId) clearInterval(meetingTimerId);
    }
  };
};
