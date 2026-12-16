/* ===================================================================
   MR 일일보고 PLUS — 실서버 연결 다리 (mr1-lake.vercel.app)
   -------------------------------------------------------------------
   실서버에서는 /api/* 응답을 절대 가로채지 않는다(미니앱의 shim.js 대신 이 파일).
   원본 앱이 /api/reports 로 받아 둔 window.reports 를 PLUS 화면이 그대로 읽는다.

   · PLUS 화면(plus.js)  : window.PLUS_LIVE_REPORTS() 로 보고를 읽고,
                           보고가 바뀌면 window.PLUS.reloadData() 로 다시 계산
   · 이월관리(rollover.js): window.reports 를 카드로 읽고, 수거월 수동 조정만
                           이 기기(mrplus.rollover.v1.live.move)에 저장
   =================================================================== */
(function () {
  'use strict';

  window.PLUS_LIVE = true;
  window.PLUS_DATA = window.PLUS_DATA || { reports: [], ownerBranches: {}, schedules: [] };

  function arr(r) {
    return [r.id, r.createdAt, r.updatedAt, r.date, r.owner, r.client, r.clientCode,
      r.branchName, r.type, r.product, r.amount, r.collectionYear, r.collectionMonth,
      r.prescriptionDone, r.successCase];
  }

  /* 원본 앱의 보고 배열(window.reports) → PLUS 화면이 읽는 배열 형태 */
  window.PLUS_LIVE_REPORTS = function () {
    var list = Array.isArray(window.reports) ? window.reports : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r || !r.date) continue;
      out.push(arr(r));
    }
    return out;
  };

  /* 이월관리의 옛 경로(가짜 월간현황 행 주입)는 실서버에서 쓰지 않는다.
     실제 보고가 곧 월간현황이므로 여기서는 아무것도 바꾸지 않는다. */
  window.PLUS_SHIM = {
    prefix: 'plus-ro-',
    applyRollover: function () {
      var n = window.PLUS_LIVE_REPORTS().length;
      return { total: n, synced: 0 };
    }
  };

  /* 사이트가 이미 가진 일정(전시회 참석 · 휴일) → 캘린더에 읽기 전용으로 얹는다 */
  var liveExtra = { exhibitions: null };

  function fetchJSON(path) {
    try {
      return fetch(path, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  /* 전시회는 전시회 화면을 열어야 원본 앱이 불러오므로, 캘린더를 위해 한 번만 읽어 둔다(읽기 전용) */
  function prefetchExtra() {
    if (liveExtra.exhibitions) return;
    fetchJSON('/api/exhibitions').then(function (rows) {
      if (!Array.isArray(rows)) return;
      liveExtra.exhibitions = rows;
      try { if (window.PLUS && window.PLUS.reloadData) window.PLUS.reloadData(); } catch (e) {}
    });
  }

  window.PLUS_LIVE_SCHEDULES = function () {
    var out = [];
    var ex = (Array.isArray(window.exhibitionEvents) && window.exhibitionEvents.length)
      ? window.exhibitionEvents
      : (liveExtra.exhibitions || []);
    ex.forEach(function (e) {
      if (!e) return;
      var days = Array.isArray(e.days) && e.days.length ? e.days : null;
      if (days) {
        days.forEach(function (d) {
          if (!d || !d.date) return;
          out.push({
            id: 'ex-' + (d.id || (e.id + '-' + d.date)), date: d.date, time: '',
            title: e.title || '전시회 참석', cat: '견본·판촉',
            memo: [
              d.attendees && d.attendees.length ? '참석 ' + d.attendees.join(', ') : '',
              e.memo || ''
            ].filter(Boolean).join(' · '),
            notify: false, readonly: true, source: '전시회 참석'
          });
        });
      } else if (e.date) {
        out.push({
          id: 'ex-' + e.id, date: e.date, time: '', title: e.title || '전시회 참석',
          cat: '견본·판촉', memo: e.attendees && e.attendees.length ? '참석 ' + e.attendees.join(', ') : '',
          notify: false, readonly: true, source: '전시회 참석'
        });
      }
    });
    var days = Array.isArray(window.teamCalendarDays) ? window.teamCalendarDays : [];
    days.forEach(function (d) {
      if (!d || !d.date || d.status !== 'holiday') return;
      out.push({
        id: 'hd-' + d.date, date: d.date, time: '',
        title: d.label && d.label !== '휴일' ? d.label : '휴일', cat: '휴가',
        memo: '사이트 휴일 설정', notify: false, readonly: true, source: '휴일 설정'
      });
    });
    return out;
  };

  /* 보고 목록이 바뀌면(처음 불러오기·저장·수정·삭제) PLUS 화면만 다시 계산한다 */
  function signature() {
    var list = Array.isArray(window.reports) ? window.reports : [];
    var top = 0;
    for (var i = 0; i < list.length && i < 60; i++) {
      var u = Number(list[i] && list[i].updatedAt) || 0;
      if (u > top) top = u;
    }
    return list.length + ':' + top;
  }
  var seen = '';
  function announce() {
    var list = Array.isArray(window.reports) ? window.reports : [];
    if (!list.length) return;
    var sig = signature();
    if (sig === seen) return;
    seen = sig;
    try { if (window.PLUS && typeof window.PLUS.reloadData === 'function') window.PLUS.reloadData(); } catch (e) {}
    try { if (window.MRRO && typeof window.MRRO.refresh === 'function') window.MRRO.refresh(); } catch (e) {}
  }
  setInterval(announce, 700);
  document.addEventListener('DOMContentLoaded', function () { setTimeout(prefetchExtra, 1200); setTimeout(announce, 0); });
  window.addEventListener('load', function () { setTimeout(prefetchExtra, 800); setTimeout(announce, 0); });
})();
