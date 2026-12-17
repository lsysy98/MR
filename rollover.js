/* ===================================================================
   이월 관리 — 최초 보고만 자동 이월 · 그 뒤 수거월은 자유 이동(초과는 경고만)
   (담당자별 한도 · 월 아코디언 · 원터치 이동 · 월간현황 실시간 연동)
   일일현황·월간현황·실적·분석·캘린더와 같은 워크스페이스의 다섯 번째 화면.
   - 담당자는 헤더의 ‘담당자 선택’(#owner) 하나로만 정한다. 화면 안에 별도 선택을 두지 않는다.
   - 계산용 데이터는 mrplus.rollover.v1.* 에만 저장한다(실제 보고·일정 키와 분리).
   =================================================================== */
(function () {
  'use strict';

  var BASE_KEY = '2026-01';
  var LIMIT = 1700000;                      // 기본 월 한도 170만 원
  var LIMITS = { '성진욱': 700000 };         // 담당자별 예외: 성진욱 70만 원
  var MAX_HOPS = 24;
  var MAX_CARDS = 12;
  var NS = 'mrplus.rollover.v1';
  var META_KEY = NS + '.meta';
  var DATA_V = 4;   // 규칙이 바뀌면 올린다(예전 연습 기록은 비우고 예시로 다시 시작)
  var FALLBACK_OWNERS = ['성진욱', '김무영', '김태홍', '이승엽', '제성규', '송진영', '이현욱'];
  var DEFAULT_OWNER = '이승엽';
  /* 실서버 모드 — 보고는 /api/reports 실제 데이터를 그대로 읽고,
     수거월 수동 조정만 이 기기에 저장한다(DB·기존 보고는 건드리지 않는다). */
  var LIVE = !!window.PLUS_LIVE;
  var LIVE_OV_KEY = NS + '.live.move';        // (예전) 초안 키 — 계속 읽는다
  var LIVE_DRAFT_KEY = NS + '.live.draft';    // 초안 · 미리보기 — 카드의 ←·→ 는 여기에만 저장
  var LIVE_APPLIED_KEY = NS + '.live.applied'; // 확정 — ‘이대로 설정’을 눌렀을 때만 · 월간현황이 이 값을 읽는다

  var OWNERS = (function () {
    var sel = document.getElementById('owner');
    var list = sel ? Array.prototype.map.call(sel.options, function (o) { return o.value; }).filter(Boolean) : [];
    return list.length ? list : FALLBACK_OWNERS.slice();
  })();

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function num(v) { return Number(v) || 0; }
  function limitFor(owner) { return LIMITS[owner] || LIMIT; }
  /* 한도(기본 170만 · 성진욱 70만)와 초과 표시는 2027년 1월 수거분부터만 적용한다.
     2026년 12월 이하는 금액이 넘어도 초과 표시를 띄우지 않는다. */
  function limitActive(key) { return String(key || '') >= '2027-01'; }
  function man(v) {
    var n = num(v) / 10000;
    return Number.isInteger(n) ? n.toLocaleString('ko-KR') : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  }
  function rawMan(v) { return String(num(v) / 10000); }
  function keyOf(date) { return String(date || '').slice(0, 7); }
  function monthDiff(from, to) {
    return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7)));
  }
  function shiftMonth(key, n) {
    var y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7));
    var t = y * 12 + (m - 1) + n;
    return Math.floor(t / 12) + '-' + pad2(((t % 12) + 12) % 12 + 1);
  }
  function lastDay(key) {
    var y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7));
    return new Date(y, m, 0).getDate();
  }
  function clampDay(key, day) {
    var d = Math.round(Number(day) || 1);
    return Math.min(Math.max(1, d), lastDay(key));
  }
  function makeDate(key, day) { return key + '-' + pad2(clampDay(key, day)); }
  function dateShort(date) { return num(String(date).slice(5, 7)) + '/' + num(String(date).slice(8, 10)); }
  function dayOf(date) { return num(String(date).slice(8, 10)); }
  function monthName(key) {
    var y = Number(key.slice(0, 4));
    return (y === 2026 ? '' : y + '년 ') + num(key.slice(5, 7)) + '월';
  }
  function dateLabel(date) { return monthName(keyOf(date)) + ' ' + num(String(date).slice(8, 10)) + '일'; }
  /* ---------- 보고일자(고정) / 수거월(이동) 구분 ----------
     reportDate = 보고일자 — 카드를 어느 달로 옮겨도 절대 바뀌지 않는다.
     date       = 수거일 — 이월·앞당김으로 달라지는 값(수거월). */
  function reportDateOf(it) { return it.reportDate || it.entered || it.date; }
  function reportShort(it) { return dateShort(reportDateOf(it)); }
  function monthNo(key) { return num(String(key).slice(5, 7)); }
  function colMonthOf(it) { return monthNo(keyOf(it.date)); }
  /* 기본 수거월 = 보고한 달 + 1개월
     “보고를 2월에 하면 원래 3월 수거야. 한 달 넘어야 수거가 가능하니까.”
     12월 보고 → 1월 수거 · 1월 보고 → 2월 수거 · 2월 보고 → 3월 수거 */
  function baseKeyOf(it) { return shiftMonth(keyOf(reportDateOf(it)), 1); }
  function baseDateOf(it) {
    var d = reportDateOf(it);
    return makeDate(shiftMonth(keyOf(d), 1), dayOf(d));   // 같은 날짜, 한 달 뒤
  }
  function retMonthOf(it) { return monthNo(baseKeyOf(it)); }

  /* ---------- 품목 표기 (원본 사이트와 같은 규칙) ----------
     경구제는 계열 수로 센다 — 항생제·진통제·소화기제 3계열이면 '3제', 2계열이면 '2제'.
     클로르(구강소독제)는 따로 세서 뒤에 '+클로르', 클로르만 있으면 '클로르'.
     대표 품목은 계열 우선순위(항생제 → 진통제 → 소화기제)에서 그 계열의 가장 비싼 품목.
     원본 사이트(일일현황·월간현황)의 productShortLabel이 있으면 그것을 그대로 쓰고,
     단독 미리보기에서는 같은 규칙을 여기서 계산한다. */
  var P_GROUPS = [
    { group: '항생제', items: ['아목시스', '아목시클라', '세파클리'] },
    { group: '진통제', items: ['록소리펜', '나프록소', '아세클로페낙'] },
    { group: '소화기제', items: ['알마펜', '모사프리', '에스오메프라졸'] },
    { group: '구강소독제', items: ['클로르 100ml', '클로르 15ml'] }
  ];
  var P_PRICE = {
    '항생제': ['세파클리', '아목시클라', '아목시스'],
    '진통제': ['아세클로페낙', '나프록소', '록소리펜'],
    '소화기제': ['에스오메프라졸', '모사프리', '알마펜'],
    '구강소독제': ['클로르 100ml', '클로르 15ml']
  };
  var P_LEGACY = {
    '3제+클로르': ['아목시스', '록소리펜', '모사프리', '클로르 100ml'],
    '3제': ['아목시스', '록소리펜', '모사프리'],
    '클로르': ['클로르 100ml']
  };
  function pGroupOf(name) {
    for (var i = 0; i < P_GROUPS.length; i++) {
      if (P_GROUPS[i].items.indexOf(name) >= 0) return P_GROUPS[i].group;
    }
    return '';
  }
  /* 쉼표 목록 → 품목 배열. 예전 뭉뚱그린 값('3제'·'3제+클로르'·'클로르')은 실제 품목으로 편다. */
  function pNamesOf(value) {
    var out = [];
    String(value || '').split(',').forEach(function (raw) {
      var t = raw.trim();
      if (!t) return;
      var add = P_LEGACY[t] || [t];
      add.forEach(function (n) { if (out.indexOf(n) < 0) out.push(n); });
    });
    return out;
  }
  function pTopOf(groupName, items) {
    var order = P_PRICE[groupName] || [];
    for (var i = 0; i < order.length; i++) {
      if (items.indexOf(order[i]) >= 0) return order[i];
    }
    return items[0] || '';
  }
  function pLabelLocal(value) {
    var list = pNamesOf(value);
    if (!list.length) return '';
    var oral = [], other = [], sizes = [], chlor = false;
    list.forEach(function (n) {
      var g = pGroupOf(n);
      if (g === '구강소독제') { chlor = true; sizes.push(n.replace(/^클로르\s*/, '')); }
      else if (g) { if (oral.indexOf(g) < 0) oral.push(g); }
      else other.push(n);
    });
    var label = oral.length ? oral.length + '제' : '';
    if (oral.length && chlor) label += '+클로르';
    else if (!oral.length && chlor) label = '클로르';
    if (!label) return list.join(', ');
    if (!oral.length) return label + (sizes.length ? ' · ' + sizes.join(' / ') : '');
    var rep = '';
    ['항생제', '진통제', '소화기제'].some(function (g) {
      var inGroup = list.filter(function (n) { return pGroupOf(n) === g; });
      if (!inGroup.length) return false;
      rep = pTopOf(g, inGroup);
      return true;
    });
    if (!rep) rep = other[0] || list[0];
    var known = list.filter(function (n) { return !!pGroupOf(n); });
    if (known.length > 1) rep += ' 외 ' + (known.length - 1) + '건';
    return label + ' · ' + rep;
  }
  function productLabel(value) {
    if (typeof window.productShortLabel === 'function') {
      try {
        var s = window.productShortLabel(value);
        if (s) return s;
      } catch (e) {}
    }
    return pLabelLocal(value);
  }
  /* 카드 특징 줄 — 품목 설명은 위 품목 줄이 맡고, 특징 줄에는 나머지 설명만 남긴다
     (예: '아목시스·록소·모사 3제 + 클로르 100ml · 처방량 15% 판촉물 지원 · 체어 3대' → '처방량 15% 판촉물 지원 · 체어 3대')
     단, 판촉물·샘플·종이컵 같은 ‘지원 약속’은 무엇보다 앞에 온다 — 치과에 뭐를 지원해 주기로 했는지가 먼저 보여야 한다. */
  var PRODUCT_RE = /클로르|\d제|아목시스|아목시클라|세파클리|록소리펜|록소|나프록소|아세클로페낙|알마펜|모사프리|모사|에스오메프라졸/;
  var SUPPORT_RE = /지원|판촉|샘플|종이컵|물티슈|증정|사은|서비스/;
  function isSupportNote(t) { return SUPPORT_RE.test(String(t || '')); }
  function noteParts(it) {
    var d = String(it.detail || '').trim();
    if (!d) return [];
    var parts = d.split(' · ');
    if (parts.length > 1) return parts.slice(1);
    return PRODUCT_RE.test(d) ? [] : parts;
  }
  // 지원 약속 먼저, 그다음 일반 특징(체어 대수·교육·통계 수거 등)
  function noteOrdered(it) {
    var parts = noteParts(it);
    var sup = parts.filter(isSupportNote);
    var etc = parts.filter(function (t) { return !isSupportNote(t); });
    return sup.concat(etc);
  }
  function noteOf(it) { return noteOrdered(it).join(' · '); }
  /* 수정 화면에서 품목을 바꿨을 때, 상세줄 앞의 옛 품목 설명을 새 품목 이름으로 바꾼다 */
  function detailForProduct(detail, product) {
    var d = String(detail || '').trim();
    var head = pNamesOf(product).join(', ');
    if (!d) return '';
    var parts = d.split(' · ');
    if (parts.length <= 1) return '';
    return head + ' · ' + parts.slice(1).join(' · ');
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ic(name) {
    return '<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="#' + name + '"></use></svg>';
  }

  /* ---------- 저장소 ---------- */
  var store = (function () {
    var ok = true, mem = {};
    try {
      window.localStorage.setItem(NS + '.probe', '1');
      window.localStorage.removeItem(NS + '.probe');
    } catch (e) { ok = false; }
    return {
      get: function (k) { try { return ok ? window.localStorage.getItem(k) : (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null); } catch (e) { return null; } },
      set: function (k, v) { try { if (ok) { window.localStorage.setItem(k, v); } else { mem[k] = v; } } catch (e) { ok = false; mem[k] = v; } },
      del: function (k) { try { if (ok) { window.localStorage.removeItem(k); } } catch (e) {} delete mem[k]; },
      clearAll: function () {
        try {
          if (ok) {
            Object.keys(window.localStorage).forEach(function (k) {
              if (k.indexOf(NS) === 0) window.localStorage.removeItem(k);
            });
          }
        } catch (e) {}
        mem = {};
      }
    };
  })();

  /* ---------- 상태 ---------- */
  var state = { owner: '', items: [], log: [], seq: 0, activeMonth: BASE_KEY };
  var knownIds = {};
  var pulseId = null;
  var toastTimer = null;
  var movePairTimer = null;
  var booted = false;
  var wasRollover = false;
  var tailOpen = {};   // 달별 ‘이월 상세 내역’ 펼침 상태
  var undoState = null; // 직전 동작을 되돌리기 위한 스냅숏
  var undoApplied = null; // ‘이대로 설정’을 되돌리기 위한 직전 확정 상태
  var railScrollKeep = null; // 다시 그리기 직전 레일의 scrollLeft — 7월(맨 왼쪽)로 튀지 않게 복원한다
  var monthlyDirty = false; // 월간현황에 다시 그려야 할 변경이 있는지
  var railNeedsCenter = false; // 월 상자 레일을 현재월 기준으로 가운데 맞출 필요가 있는지

  function headerOwner() {
    var sel = document.getElementById('owner');
    var v = sel && sel.value ? String(sel.value).trim() : '';
    return OWNERS.indexOf(v) >= 0 ? v : '';
  }
  // 헤더에서 고른 담당자 → 없으면 마지막으로 보던 담당자 → 없으면 본인(이승엽)
  function currentOwner() {
    var h = headerOwner();
    if (h) { state.owner = h; return h; }
    if (state.owner) return state.owner;
    state.owner = DEFAULT_OWNER;
    return state.owner;
  }
  function ownerItems(owner) {
    var o = owner || currentOwner();
    return state.items.filter(function (i) { return i.owner === o; });
  }
  function byId(id) {
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i];
    return null;
  }
  /* ---------- 지점( branch ) ---------- */
  // 지점 이름이 비어 있으면 거래처 이름을 지점 대신 쓴다(지점을 하나도 빠뜨리지 않게).
  function branchKey(it) {
    var b = String((it && it.branch) || '').trim();
    return b || String((it && it.client) || '').trim() || '지점 미지정';
  }
  function branchTally(list, seed) {
    var counts = {}, order = [];
    function bump(k) {
      if (!Object.prototype.hasOwnProperty.call(counts, k)) { counts[k] = 0; order.push(k); }
      counts[k] += 1;
    }
    if (seed) Object.keys(seed).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(counts, k)) { counts[k] = 0; order.push(k); }
    });
    (list || []).forEach(function (it) { bump(branchKey(it)); });
    var vals = order.map(function (k) { return counts[k]; });
    var uniq = order.length;
    var max = uniq ? Math.max.apply(null, vals) : 0;
    var min = uniq ? Math.min.apply(null, vals) : 0;
    var sq = vals.reduce(function (n, c) { return n + c * c; }, 0);
    return {
      counts: counts, order: order, uniq: uniq, max: max, min: min,
      spread: max - min, sq: sq,
      short: function (n) {
        return order.slice().sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1); })
          .slice(0, n || 99);
      }
    };
  }
  function branchWord(t) {
    if (!t || !t.uniq) return '';
    if (t.uniq === 1) return '지점 1곳';
    return '지점 ' + t.uniq + '곳 ' + (t.spread <= 1 ? '균등' : '최다 ' + t.max + '건');
  }

  /* ---------- 배정 방식 ----------
     자동으로 넘기는 것은 ‘처음 보고가 들어올 때’ 한 번뿐이다.
       · 새 보고의 기본 수거월 = 보고한 달 + 1개월
       · 그 달 합계 + 이번 건이 한도(기본 170만 · 성진욱 70만)를 넘으면 그다음 달,
         그 달도 넘으면 또 그다음 달로 넘긴다(자동 이월).
     사용자가 카드의 ←/→ 나 수정으로 직접 수거월을 바꾼 뒤에는 막지도 밀지도 않는다 —
     옮긴 달에 그대로 두고 그 달에 ‘초과’ 경고만 단다(재정렬·고정 버튼은 없다). */
  function monthUsed(owner, key, excludeId) {
    return state.items.reduce(function (n, it) {
      if (it.owner !== owner || (excludeId && it.id === excludeId)) return n;
      return keyOf(it.date) === key ? n + num(it.amount) : n;
    }, 0);
  }
  // 새 보고 1건이 들어갈 수거월 — 기본 수거월부터 한도가 남는 첫 달까지
  function autoColKey(owner, reportDate, amount, excludeId) {
    var limit = limitFor(owner), amt = num(amount);
    var k = shiftMonth(keyOf(reportDate), 1);
    if (!limitActive(k)) return k;        // 2026년 12월 이하 수거분은 한도 미적용
    if (amt > limit) return k;            // 한 건이 한도를 넘으면 밀어도 소용없다 — 그 달에 둔다
    for (var i = 0; i < MAX_HOPS && i < 12; i++) {
      if (monthUsed(owner, k, excludeId) + amt <= limit) break;
      k = shiftMonth(k, 1);
    }
    return k;
  }
  function syncRoll(owner) {
    var limit = limitFor(owner);
    var mine = state.items.filter(function (i) { return i.owner === owner; });
    var byMonth = {};
    mine.forEach(function (it) {
      if (!it.reportDate) it.reportDate = it.entered || it.date;
      it.entered = it.reportDate;
      var k = keyOf(it.date);
      byMonth[k] = (byMonth[k] || 0) + num(it.amount);
    });
    mine.forEach(function (it) {
      var k = keyOf(it.date), bk = baseKeyOf(it);
      it.pinned = false;                                  // 고정 개념 없음
      it.roll = {
        hops: Math.max(0, monthDiff(bk, k)),
        ahead: Math.max(0, monthDiff(k, bk)),
        blocked: [],
        over: limitActive(k) && num(it.amount) > limit,                     // 한 건이 한도를 넘는 경우 (2027-01부터)
        overMonth: limitActive(k) && (byMonth[k] || 0) > limit,             // 그 달 합계가 한도를 넘는 경우
        capped: false
      };
    });
  }

  /* ---------- 요약 ---------- */
  function summary(key, items) {
    var list = items.filter(function (i) { return keyOf(i.date) === key; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq; });
    var total = list.reduce(function (n, i) { return n + num(i.amount); }, 0);
    var outflow = items.filter(function (i) { return baseKeyOf(i) === key && keyOf(i.date) !== key; });
    var inflow = items.filter(function (i) { return keyOf(i.date) === key && baseKeyOf(i) !== key; });
    return { key: key, list: list, total: total, outflow: outflow, inflow: inflow };
  }

  function monthStat(key, items, limit) {
    limit = limit || LIMIT;
    var s = summary(key, items);
    var nc = 0, ns = 0, gc = 0, gs = 0;
    s.list.forEach(function (i) {
      if (i.type === '신규') { nc += 1; ns += num(i.amount); }
      else { gc += 1; gs += num(i.amount); }
    });
    return {
      key: key, limit: limit, limited: limitActive(key), total: s.total, count: s.list.length,
      newCount: nc, newSum: ns, growthCount: gc, growthSum: gs,
      inSum: s.inflow.reduce(function (n, i) { return n + num(i.amount); }, 0),
      outSum: s.outflow.reduce(function (n, i) { return n + num(i.amount); }, 0),
      remain: limit - s.total
    };
  }

  function remainChip(st) {
    if (!st.count) return { text: '보고 없음', cls: '' };
    if (st.limited === false) return { text: '한도 미적용', cls: 'off' };
    if (st.remain > 0) return { text: man(st.remain) + '만 남음', cls: 'ok' };
    if (st.remain === 0) return { text: '한도 꽉 참', cls: 'zero' };
    return { text: (st.limit ? man(st.limit) + '만 초과 +' + man(-st.remain) + '만' : '+' + man(-st.remain) + '만 초과'), cls: 'over' };
  }

  /* ---------- 조각 ---------- */
  function gaugeHtml(total, limit) {
    limit = limit || LIMIT;
    var pct = Math.max(0, Math.min(100, (total / limit) * 100));
    var cls = 'm-gauge' + (total > limit ? ' over' : '') + (total >= limit ? ' full' : '');
    return '<div class="' + cls + '" role="img" aria-label="월 한도 ' + man(total) + '만 원 / ' + man(limit) + '만 원">' +
      '<div class="m-gauge-fill" style="width:' + pct.toFixed(2) + '%"></div>' +
      '<i style="left:25%"></i><i style="left:50%"></i><i style="left:75%"></i>' +
      '</div>' +
      '<div class="m-scale num"><span>0</span><span>' + man(limit / 2) + '만</span><span>' + man(limit) + '만</span></div>';
  }

  function chipsHtml(s, limit) {
    limit = limit || LIMIT;
    var remain = limit - s.total;
    var h = '';
    if (s.total === 0) h += '<span class="m-chip mute">아직 보고 없음</span>';
    else if (!limitActive(s.key)) h += '<span class="m-chip mute">한도 미적용</span>';
    else if (remain > 0) h += '<span class="m-chip remain">' + man(remain) + '만 원 남음</span>';
    else if (remain === 0) h += '<span class="m-chip remain zero">한도 꽉 참</span>';
    else h += '<span class="m-chip remain over">한도 초과 +' + man(-remain) + '만</span>';
    if (s.list.length) h += '<span class="m-chip">' + s.list.length + '건</span>';
    return '<div class="m-chips">' + h + '</div>';
  }

  function flowInHtml(key, items) {
    var ins = items.filter(function (i) { return keyOf(i.date) === key && baseKeyOf(i) !== key; });
    if (!ins.length) return '';
    var bySource = {};
    ins.forEach(function (i) { var k = baseKeyOf(i); bySource[k] = (bySource[k] || 0) + num(i.amount); });
    return Object.keys(bySource).sort().map(function (k) {
      return '<div class="m-flow in"><span>↙</span>' + monthName(k) + ' 수거분 ' + man(bySource[k]) + '만 원 도착 · 보고일 그대로</div>';
    }).join('');
  }

  function flowOutHtml(key, items) {
    var outs = items.filter(function (i) { return baseKeyOf(i) === key && keyOf(i.date) !== key; });
    if (!outs.length) return '';
    var byTarget = {};
    outs.forEach(function (i) {
      var k = keyOf(i.date);
      if (!byTarget[k]) byTarget[k] = { sum: 0, ahead: k < key };
      byTarget[k].sum += num(i.amount);
    });
    return Object.keys(byTarget).sort().map(function (k) {
      var b = byTarget[k];
      return '<div class="m-flow out"><span>' + (b.ahead ? '↖' : '↘') + '</span>' + monthName(k) + ' 수거로 ' + man(b.sum) + '만 원 ' + (b.ahead ? '앞당김' : '이월') + ' · 보고일 그대로</div>';
    }).join('');
  }

  function reasonText(it) {
    var b = it.roll && it.roll.blocked && it.roll.blocked[0];
    if (!b) return '';
    var txt = monthName(b.month) + ' 수거 ' + man(b.used) + '만 + ' + man(b.amount) + '만 > ' + man(limitFor(it.owner)) + '만';
    if (it.roll.hops > 1) txt += ' (다음 달도 넘쳐 ' + (it.roll.hops - 1) + '개월 더)';
    return esc(txt);
  }

  function entryHtml(it) {
    var mk = keyOf(it.date);                 // 수거월
    var bk = baseKeyOf(it);                  // 기본 수거월 = 보고월 + 1개월
    var moved = mk !== bk;
    var rolled = moved && mk > bk;
    var ahead = moved && mk < bk;
    var over = limitActive(mk) && !!(it.roll && it.roll.over);
    var cls = 'm-entry' + (rolled ? ' rolled' : '') + (ahead ? ' ahead' : '') + (pulseId === it.id ? ' fresh' : '');
    var badges = '';
    if (rolled) {
      badges += it.auto
        ? '<span class="m-badge roll" title="' + esc('보고 ' + reportShort(it) + ' 그대로 · 기본 수거월 ' + retMonthOf(it) + '월이 한도 ' + man(limitFor(it.owner)) + '만을 넘어 자동으로 ' + colMonthOf(it) + '월로 넘겼습니다 · 카드의 ←/→로 직접 바꿀 수 있습니다') + '">자동 이월</span>'
        : (LIVE && !it.manual
          ? '<span class="m-badge roll" title="' + esc('실서버에 저장된 수거월입니다 · 기본 수거월 ' + retMonthOf(it) + '월 → 저장 ' + colMonthOf(it) + '월 · 카드의 ←/→로 이 기기에서만 바꿀 수 있습니다') + '">저장 수거월</span>'
          : '<span class="m-badge roll" title="' + esc('보고 ' + reportShort(it) + ' 그대로 · 수거월을 ' + retMonthOf(it) + '월 → ' + colMonthOf(it) + '월로 옮김') + '">이월</span>');
    } else if (ahead) {
      badges += '<span class="m-badge ahead" title="' + esc('보고 ' + reportShort(it) + ' 그대로 · 수거월을 ' + retMonthOf(it) + '월 → ' + colMonthOf(it) + '월로 당김') + '">앞당김</span>';
    }
    if (over) badges += '<span class="m-badge over" title="' + esc('한 건 ' + man(it.amount) + '만 · 한도 ' + man(limitFor(it.owner)) + '만 초과') + '">초과</span>';
    var prevKey = shiftMonth(mk, -1);
    var nextKey = shiftMonth(mk, 1);
    var canPrev = mk > floorKey();
    var plabel = productLabel(it.product);            // 계열(+클로르) + 항생제 대표품목
    var pnames = pNamesOf(it.product).join(', ');     // 실제 품목 이름 전체(툴팁·읽어주기)
    var note = noteOf(it);                            // 지원 약속이 앞에 오는 특징 한 줄
    var notes = noteOrdered(it);
    var branch = String(it.branch || '').trim();
    var aria = esc(it.client) + (branch ? ' ' + esc(branch) + '지점' : '') + ' ' + man(it.amount) + '만 원 ' +
      (it.type === '신규' ? '신규' : '증대') + (plabel ? ' · ' + esc(plabel) : '') + (note ? ' · ' + esc(note) : '') +
      ' · 보고 ' + reportShort(it) + ' 고정' + (moved ? ' · 수거 ' + colMonthOf(it) + '월' : '') + ' · 수정';
    return '<li class="' + cls + '" data-mrro-action="edit" data-id="' + esc(it.id) + '" role="button" tabindex="0"' +
      ' aria-label="' + aria + '">' +
      '<div class="m-e-top">' +
      '<span class="m-tchip ' + (it.type === '신규' ? 'n' : 'g') + '">' + (it.type === '신규' ? '신규' : '증대') + '</span>' +
      '<span class="m-e-client">' + esc(it.client) + '</span>' +
      (branch ? '<span class="m-e-branch">' + esc(branch) + '</span>' : '') +
      '<span class="m-e-amt"><span class="num">' + man(it.amount) + '</span><span class="u">만</span></span>' +
      '</div>' +
      (plabel ? '<p class="m-e-prod"><span class="pv" title="' + esc(pnames) + '">' + esc(plabel) + '</span></p>' : '') +
      (notes.length ? '<p class="m-e-detail">' + notes.map(function (t, i) {
        return (i ? '<span class="sep"> · </span>' : '') +
          '<span class="' + (isSupportNote(t) ? 'sup' : 'etc') + '">' + esc(t) + '</span>';
      }).join('') + '</p>' : '') +
      (it.memo ? '<p class="m-e-memo">' + esc(it.memo) + '</p>' : '') +
      '<div class="m-e-foot">' +
      '<span class="m-e-when">' + badges +
      '<span class="rep">보고 <b class="num">' + reportShort(it) + '</b></span>' +
      (moved
        ? '<span class="col" title="' + esc('수거월만 ' + retMonthOf(it) + '월 → ' + colMonthOf(it) + '월 · 보고일 ' + reportShort(it) + '은 그대로') + '">' +
          '수거 <b class="num">' + colMonthOf(it) + '월</b><em>(기본 ' + retMonthOf(it) + '월)</em></span>'
        : '') +
      '</span>' +
      '<span class="m-e-acts" role="group" aria-label="수거월 이동 · 수정 · 삭제">' +
      '<button class="mv" type="button" data-mrro-action="move" data-id="' + esc(it.id) + '" data-dir="-1"' +
      (canPrev
        ? ' aria-label="' + esc(it.client) + ' 수거월을 ' + monthName(prevKey) + '로 옮기기 — 보고일 ' + reportShort(it) + '은 그대로">' + '← ' + num(prevKey.slice(5, 7)) + '월'
        : ' disabled aria-disabled="true" title="' + esc(monthName(mk)) + '이 기준월이라 앞 달이 없습니다" aria-label="' + esc(it.client) + ' 앞 달 없음">' + '←') +
      '</button>' +
      '<button class="mv" type="button" data-mrro-action="move" data-id="' + esc(it.id) + '" data-dir="1"' +
      ' aria-label="' + esc(it.client) + ' 수거월을 ' + monthName(nextKey) + '로 옮기기 — 보고일 ' + reportShort(it) + '은 그대로">' + num(nextKey.slice(5, 7)) + '월 →</button>' +
      '<button class="mact edit" type="button" data-mrro-action="edit" data-id="' + esc(it.id) + '"' +
      ' aria-label="' + esc(it.client) + ' 보고 수정">수정</button>' +
      '<button class="mact del" type="button" data-mrro-action="delete" data-id="' + esc(it.id) + '"' +
      ' aria-label="' + esc(it.client) + ' 보고 삭제">삭제</button>' +
      '</span>' +
      '</div>' +
      '</li>';
  }

  // v10: 목록은 접지 않는다 — 그 달 보고 전부를 처음부터 다 보여 준다
  function entriesHtml(s, owner) {
    if (!s.list.length) {
      var msg = s.key === BASE_KEY
        ? '이 달에 아직 보고가 없습니다'
        : '비어 있는 달입니다 · 카드의 ←·→로 이 달로 옮기면 여기로 옵니다';
      var seedBtn = (!LIVE && s.key === floorKey() && s.total === 0)
        ? '<button class="btn" type="button" data-mrro-action="seed-example">12월~2월 예시 ' + man(seedTotal(owner)) + '만 원 채우기</button>'
        : '';
      return '<div class="m-empty">' + msg + seedBtn + '</div>';
    }
    return '<ul class="m-entries">' + s.list.map(entryHtml).join('') + '</ul>';
  }

  /* ---------- 월 아코디언 (슬림) ---------- */
  function tabHtml(key, items, limit, isActive) {
    var st = monthStat(key, items, limit);
    var limited = limitActive(key);
    var pct = Math.max(0, Math.min(100, (st.total / st.limit) * 100));
    var chip = remainChip(st);
    var over = limited && st.total > st.limit;   // 한도를 넘은 달(2027-01부터) — 박스 자체를 빨갛게
    var flag = '';
    if (over) flag = '<span class="mf-flag bad">초과</span>';
    else if (key === BASE_KEY) flag = '<span class="mf-flag soft">기준월</span>';
    else if (st.inSum) flag = '<span class="mf-flag">이월</span>';
    var aria = monthName(key) + (over ? ' · 한도 ' + man(st.limit) + '만 초과 ' + man(st.total - st.limit) + '만' : '') +
      ' · 신규 ' + st.newCount + '건 ' + man(st.newSum) + '만 · 증대 ' + st.growthCount + '건 ' + man(st.growthSum) + '만 · 총 ' + man(st.total) + '만 · ' + chip.text;
    if (!isActive) {
      return '<button class="mtab slim' + (over ? ' over' : '') + '" type="button" role="tab"' +
        ' data-mrro-action="month" data-month="' + key + '" aria-selected="false"' +
        ' aria-controls="mrroHero" tabindex="-1" aria-label="' + esc(aria) + '">' +
        '<span class="mtab-mini">' +
        '<span class="mm-name">' + num(key.slice(5, 7)) + '<span class="w">월</span></span>' +
        '<span class="mm-k">신<b>' + st.newCount + '</b>·증<b>' + st.growthCount + '</b></span>' +
        '<span class="mm-t"><b>' + man(st.total) + '</b>만</span>' +
        '</span>' +
        (over ? '<span class="mm-over">초과</span>' : '') +
        '</button>';
    }
    return '<button class="mtab wide' + (over ? ' over' : '') + '" type="button" role="tab"' +
      ' data-mrro-action="month" data-month="' + key + '" aria-selected="true"' +
      ' aria-controls="mrroHero" tabindex="0" aria-label="' + esc(aria) + '">' +
      '<span class="mtab-full" aria-hidden="true">' +
      '<span class="mf-top">' +
      '<span class="mf-name"><span class="n">' + num(key.slice(5, 7)) + '</span><span class="w">월</span></span>' + flag +
      '<span class="mf-tot"><b>' + man(st.total) + '</b><em>' + (limited ? '만 / ' + man(st.limit) + '만' : '만') + '</em></span>' +
      '</span>' +
      '<span class="mf-line">' +
      '<span class="mf-k">신규 <b>' + st.newCount + '</b></span><span class="mf-dot">·</span>' +
      '<span class="mf-k">증대 <b>' + st.growthCount + '</b></span>' +
      '<span class="mf-rem ' + chip.cls + '">' + chip.text + '</span>' +
      (limited ? '<span class="mf-gauge' + (over ? ' over' : '') + '"><i style="width:' + pct.toFixed(2) + '%"></i></span>' : '') +
      '</span>' +
      '</span>' +
      '</button>';
  }

  function accordionHtml(keys, items, limit, active) {
    var labels = keys.map(function (k) { return num(k.slice(5, 7)); }).join('·');
    return '<div class="mrro-wrap">' +
      '<div class="mrro-fade l" aria-hidden="true"></div>' +
      '<div class="mrro-fade r" aria-hidden="true"></div>' +
      '<div class="mrro-railrow">' +
      '<button class="mrro-arrow prev" type="button" data-mrro-action="rail-prev" aria-label="앞 달로 넘기기" aria-disabled="true">‹</button>' +
      '<div class="mrro-rail" role="tablist" aria-label="' + labels + '월 한눈에 보기" aria-orientation="horizontal">' +
      keys.map(function (k) { return tabHtml(k, items, limit, k === active); }).join('') +
      '</div>' +
      '<button class="mrro-arrow next" type="button" data-mrro-action="rail-next" aria-label="뒤 달로 넘기기" aria-disabled="true">›</button>' +
      '</div>' +
      '</div>';
  }

  function railEl() { return $('#mrroMacc .mrro-rail'); }

  /* 기준월(지금 펼친 달)을 레일 가운데에 놓는다 — 처음 열 때 가운데 칸이 늘 이번 달(현재월)
     레일 끝(첫 달·마지막 달)에서도 가운데에 올 수 있게, 모자란 쪽에만 빈 여백을 둔다.

     2026-12-17: 탭을 누르면 카드·탭을 다시 그리므로 새 레일은 scrollLeft 0(맨 왼쪽 = 7월)에서 시작한다.
     그래서 ① 다시 그리기 직전 자리(railScrollKeep)로 ‘즉시’ 복원하고(애니메이션 없이)
          ② 다음 프레임에서 그 자리에서 목표 중앙으로만 부드럽게 옮긴다.
     → 12월에서 1월을 눌러도 7월로 튀었다 돌아오지 않고 오른쪽으로 살짝만 움직인다. */
  function centerActiveTab(smooth) {
    var rail = railEl();
    if (!rail || !rail.clientWidth) { railNeedsCenter = true; return; }
    var tabs = $$('.mtab', rail);
    var tab = rail.querySelector('.mtab.wide') || rail.querySelector('.mtab[aria-selected="true"]') || tabs[0];
    if (!tab || !tabs.length) { railNeedsCenter = true; return; }
    var idx = tabs.indexOf(tab);
    var gap = 5;
    var aw = tab.getBoundingClientRect().width;
    var need = Math.max(0, (rail.clientWidth - aw) / 2);
    var leftW = 0, rightW = 0, i;
    for (i = 0; i < idx; i++) leftW += tabs[i].getBoundingClientRect().width + gap;
    for (i = idx + 1; i < tabs.length; i++) rightW += tabs[i].getBoundingClientRect().width + gap;
    rail.style.paddingLeft = Math.max(0, Math.round(need - leftW)) + 'px';
    rail.style.paddingRight = Math.max(0, Math.round(need - rightW)) + 'px';
    /* ① 직전 자리로 즉시 복원 — 여기서 0(맨 왼쪽)에 남아 있으면 7월부터 스르륵 움직인다 */
    if (railScrollKeep != null) { try { rail.scrollLeft = railScrollKeep; } catch (e) {} }
    var rr = rail.getBoundingClientRect(), tr = tab.getBoundingClientRect();
    if (!rr.width || !tr.width) { railNeedsCenter = true; return; }
    railNeedsCenter = false;
    var max = Math.max(0, rail.scrollWidth - rail.clientWidth);
    var delta = (tr.left + tr.width / 2) - (rr.left + rr.width / 2);
    var target = Math.max(0, Math.min(max, Math.round(rail.scrollLeft + delta)));
    railScrollKeep = target;
    if (smooth && typeof rail.scrollTo === 'function') {
      /* ② 복원이 화면에 반영된 다음 프레임에서 그 자리 → 목표 중앙으로만 */
      requestAnimationFrame(function () { rail.scrollTo({ left: target, behavior: 'smooth' }); });
    } else {
      rail.scrollLeft = target;
    }
  }

  function updateRailNav() {
    var macc = $('#mrroMacc');
    if (!macc) return;
    var rail = railEl();
    if (!rail) return;
    var maxLeft = Math.max(0, rail.scrollWidth - rail.clientWidth);
    var canScroll = maxLeft > 2;
    var atStart = rail.scrollLeft <= 2;
    var atEnd = rail.scrollLeft >= maxLeft - 2;
    macc.classList.toggle('scrollable', canScroll);
    var prev = $('.mrro-arrow.prev', macc), next = $('.mrro-arrow.next', macc);
    var fl = $('.mrro-fade.l', macc), fr = $('.mrro-fade.r', macc);
    if (prev) { prev.setAttribute('aria-disabled', String(!(canScroll && !atStart))); prev.classList.toggle('on', canScroll && !atStart); }
    if (next) { next.setAttribute('aria-disabled', String(!(canScroll && !atEnd))); next.classList.toggle('on', canScroll && !atEnd); }
    if (fl) fl.classList.toggle('on', canScroll && !atStart);
    if (fr) fr.classList.toggle('on', canScroll && !atEnd);
  }

  function wireRail() {
    var rail = railEl();
    if (!rail) return;
    /* 월 상자 레일은 위치 복원을 ‘즉시’ 해야 한다. CSS 의 scroll-behavior:smooth 를 그대로 두면
       scrollLeft 대입만으로도 애니메이션이 걸려, 다시 그린 직후 맨 왼쪽(7월)에서 목표 달까지
       스르륵 이동하는 것처럼 보인다(2026-12-17). 부드러운 이동은 scrollTo({behavior:'smooth'})로만. */
    rail.style.scrollBehavior = 'auto';
    if (!rail.getAttribute('data-wired')) {
      rail.setAttribute('data-wired', '1');
      rail.addEventListener('scroll', updateRailNav, { passive: true });
    }
    updateRailNav();
  }

  function scrollRail(dir) {
    var rail = railEl();
    if (!rail) return;
    var step = Math.max(170, Math.round(rail.clientWidth * 0.72));
    var maxLeft = Math.max(0, rail.scrollWidth - rail.clientWidth);
    var target = Math.min(maxLeft, Math.max(0, rail.scrollLeft + dir * step));
    rail.scrollTo({ left: target, behavior: 'smooth' });
    setTimeout(updateRailNav, 420);
  }

  /* ---------- 위로 스크롤하면 붙는 미니 요약 바 (딱 한눈에) ---------- */
  function miniBarHtml(key, items, limit) {
    var st = monthStat(key, items, limit);
    var limited = limitActive(key);
    var cls = '', text = '';
    if (!st.count) { cls = 'full'; text = '보고 없음'; }
    else if (!limited) { text = '한도 미적용'; }
    else if (st.remain > 0) { text = man(st.remain) + '만 남음'; }
    else if (st.remain === 0) { cls = 'full'; text = '한도 꽉 참'; }
    else { cls = 'over'; text = '+' + man(-st.remain) + '만 초과'; }
    return '<span class="mb-month">' + monthName(key) + '</span>' +
      '<span class="mb-amt' + (limited && st.remain < 0 ? ' over' : '') + '"><b>' + man(st.total) + '</b><span class="u">만</span></span>' +
      '<span class="mb-new">(신' + st.newCount + ')</span>' +
      '<span class="mb-dot">·</span>' +
      '<span class="mb-tag ' + cls + '">' + text + '</span>';
  }

  function paintMiniBar(items, limit) {
    var box = $('#mrroBarIn');
    if (!box) return;
    var key = state.activeMonth || BASE_KEY;
    box.innerHTML = miniBarHtml(key, items || ownerItems(), limit || limitFor(currentOwner()));
  }

  function pairPart(key, items, limit) {
    var st = monthStat(key, items, limit);
    // 이동 직후 두 달 요약은 월 이름 · 금액 · 건수만 (설명은 뺀다)
    return '<span class="mb-p"><span class="mb-pm">' + monthName(key) + ' 수거</span>' +
      '<span class="mb-pa"><b>' + man(st.total) + '</b><span class="u">만</span></span>' +
      '<span class="mb-pn">(신' + st.newCount + ')</span></span>';
  }

  function movePairHtml(fromKey, toKey) {
    var items = ownerItems(), limit = limitFor(currentOwner());
    return pairPart(fromKey, items, limit) + '<span class="mb-arrow"> → </span>' + pairPart(toKey, items, limit);
  }

  function movePairText(fromKey, toKey) {
    var items = ownerItems(), limit = limitFor(currentOwner());
    function t(k) {
      var st = monthStat(k, items, limit);
      return monthName(k) + ' 수거 ' + man(st.total) + '만(신규' + st.newCount + ')';
    }
    return t(fromKey) + ' → ' + t(toKey);
  }

  function clearMovePair() {
    var el = $('#mrroBarMove');
    clearTimeout(movePairTimer);
    if (!el) return;
    el.hidden = true;
    el.innerHTML = '';
  }
  function setMovePair(fromKey, toKey) {
    var el = $('#mrroBarMove');
    if (!el) return;
    if (!fromKey || !toKey || fromKey === toKey) { clearMovePair(); return; }
    el.innerHTML = movePairHtml(fromKey, toKey);
    el.hidden = false;
    clearTimeout(movePairTimer);
    movePairTimer = setTimeout(clearMovePair, 14000);
  }

  function activeRollover() { return document.body.classList.contains('view-rollover'); }
  // 관측기만 믿지 않고, 화면에 들어올 때·스크롤할 때마다 직접 위치로 판단한다
  function syncBar() {
    var macc = $('#mrroMacc');
    if (!macc || !activeRollover()) { setMiniBar(false); return; }
    var r = macc.getBoundingClientRect();
    setMiniBar(r.bottom <= 0);
  }
  function setMiniBar(show) {
    var el = $('#mrroBar');
    if (!el) return;
    var on = !!(show && activeRollover());
    el.classList.toggle('show', on);
    el.setAttribute('aria-hidden', on ? 'false' : 'true');
  }

  function ensureMiniBar() {
    if ($('#mrroBar')) return;
    document.body.insertAdjacentHTML('beforeend',
      '<div class="mrro-bar" id="mrroBar" data-mrro-action="mini-top" aria-hidden="true" aria-label="지금 펼친 달 요약 · 눌러서 위로">' +
      '<div class="mrro-bar-in" id="mrroBarIn"></div>' +
      '<div class="mrro-bar-move" id="mrroBarMove" hidden></div>' +
      '</div>');
  }

  function initMiniBar() {
    var macc = $('#mrroMacc');
    if (!macc || macc.getAttribute('data-bar-wired')) return;
    macc.setAttribute('data-bar-wired', '1');
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        var e = entries[entries.length - 1];
        setMiniBar(!e.isIntersecting && e.boundingClientRect.bottom <= 0);
      }, { threshold: 0 });
      io.observe(macc);
    } else {
      window.addEventListener('scroll', function () {
        setMiniBar(macc.getBoundingClientRect().bottom <= 0);
      }, { passive: true });
    }
  }

  // 이월 상세는 메인에서 빼고, 맨 아래 접이식으로만 보여 준다(앞당긴 보고도 같은 목록에 표시)
  function tailHtml(key, s, out) {
    var all = s.outflow.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq; });
    if (!all.length) return '';
    var open = !!tailOpen[key];
    var hasAhead = all.some(function (i) { return keyOf(i.date) < baseKeyOf(i); });
    var lines = all.map(function (i) {
      var ahead = keyOf(i.date) < baseKeyOf(i);
      var branch = String(i.branch || '').trim();
      return '<li><span>' + esc(i.client) + (branch ? ' <i>' + esc(branch) + '</i>' : '') + '</span><b>' + man(i.amount) + '만</b><em>보고 ' +
        reportShort(i) + ' → 수거 ' + num(keyOf(i.date).slice(5, 7)) + '월 · ' + (ahead ? '앞당김' : '이월') + '</em></li>';
    }).join('');
    return '<details class="m-tailwrap"' + (open ? ' open' : '') + ' data-mrro-tail="' + key + '">' +
      '<summary>' + (hasAhead ? '이월·앞당김 상세 내역' : '이월 상세 내역') + ' (수거월 이동 · ' + all.length + '건 · ' + man(out) + '만)</summary>' +
      '<ul class="m-taillist">' + lines + '</ul>' +
      '</details>';
  }

  /* 본문 머리 — 초압축: 달 이름 · 45만 / 170만 · (초과 시에만 빨간 초과 배지, 아니면 ‘남은 금액 · 건수’ 한 줄) */
  function monthDetailHtml(key, items, limit) {
    limit = limit || LIMIT;
    var s = summary(key, items);
    var limited = limitActive(key);
    var remain = limit - s.total;
    var out = s.outflow.reduce(function (n, i) { return n + num(i.amount); }, 0);   // 이월·앞당김으로 나간 금액
    var pct = Math.max(0, Math.min(100, (s.total / limit) * 100));
    var overBy = limited ? Math.max(0, s.total - limit) : 0;
    var headLine = !limited
      ? (s.list.length
        ? '<span class="mh-cnt">한도 미적용</span><span class="mh-dot">·</span><span class="mh-cnt">' + s.list.length + '건</span>'
        : '<span class="mh-cnt">보고 없음</span>')
      : overBy
      ? '<span class="mh-over-badge" title="' + esc('월 한도 ' + man(limit) + '만 · 이 달 수거 ' + man(s.total) + '만 · 넘어도 막지 않고 그대로 둡니다') + '">' +
        man(limit) + '만 초과<em>+' + man(overBy) + '만</em></span>'
      : (s.list.length
        ? '<span class="mh-rem">' + (remain > 0 ? man(remain) + '만 남음' : '한도 꽉 참') + '</span>' +
          '<span class="mh-dot">·</span><span class="mh-cnt">' + s.list.length + '건</span>'
        : '<span class="mh-cnt">보고 없음</span>');
    return '<div class="mh-top">' +
      '<span class="mh-name">' + monthName(key) + '</span>' +
      '<span class="mh-amt"><b class="num">' + man(s.total) + '</b><em>' + (limited ? '만 / ' + man(limit) + '만' : '만') + '</em></span>' +
      '</div>' +
      (limited ? '<div class="mh-gauge' + (overBy ? ' over' : '') + '"><i style="width:' + pct.toFixed(2) + '%"></i></div>' : '') +
      '<div class="mh-line' + (overBy ? ' over' : '') + '">' + headLine + '</div>' +
      entriesHtml(s, currentOwner()) +
      '<p class="m-hintline">보고·거래처 추가는 <b>CRM</b>에서만 · 여기서는 카드의 <b>수정</b>으로 금액·수거월을 고치거나 <b>삭제</b>할 수 있습니다</p>' +
      tailHtml(key, s, out);
  }

  function currentKey() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }
  /* 이월관리에서 다룰 수 있는 가장 이른 수거월 — 실서버는 데이터가 있는 첫 달 */
  function floorKey() {
    if (!LIVE) return BASE_KEY;
    var min = '';
    state.items.forEach(function (i) {
      var d = i.date || reportDateOf(i);
      if (!d) return;
      var k = keyOf(d);
      if (!min || k < min) min = k;
    });
    return min && min > BASE_KEY ? min : BASE_KEY;
  }
  function monthKeys(items) {
    var max = LIVE ? currentKey() : shiftMonth(BASE_KEY, 2);
    items.forEach(function (i) {
      [i.date, reportDateOf(i)].forEach(function (d) {
        if (!d) return;
        var k = keyOf(d);
        if (k > max) max = k;
      });
    });
    var floor = floorKey();
    var keys = [], k = floor;
    while (k <= max && keys.length < MAX_CARDS) { keys.push(k); k = shiftMonth(k, 1); }
    return keys;
  }

  /* ---------- 셸 / 페인트 ---------- */
  function shellHtml() {
    return '<div class="mrro">' +
      '<section class="mrro-card mrro-tools" id="mrroTools" aria-label="담당자 · 월 한도 · 초과 경고"></section>' +
      '<section class="mrro-card mrro-macc" id="mrroMacc" aria-label="월 한눈에 보기"></section>' +
      '<div class="mrro-grid">' +
      '<section class="mrro-card mrro-hero" id="mrroHero" role="tabpanel" aria-label="월 상세"></section>' +
      '<aside class="mrro-side">' +
      '<section class="mrro-panel"><details><summary id="mrroLogSum">배정 결정 로그</summary><ol class="mrro-log" id="mrroLog"></ol></details></section>' +
      '<section class="mrro-panel"><details><summary>규칙 정리</summary><ol class="mrro-rules">' +
      '<li><span class="n">1</span><span><b>월 한도 <span class="rule-lim">170만</span></b> · 담당자마다 신규 + 매출증대를 합쳐 한 달 <span class="rule-lim">170만</span> 원 · 성진욱 <b>70만</b> · <b>2027년 1월 수거분부터 적용</b>(2026년 12월 이하는 초과 표시 없음)</span></li>' +
      '<li><span class="n">2</span><span><b>보고 + 1개월</b> · 보고한 달의 <b>다음 달</b>이 기본 수거월입니다 · 12월 보고 → 1월 수거, 1월 보고 → 2월 수거</span></li>' +
      '<li><span class="n">3</span><span><b>처음 보고만 자동 이월</b> · 새 보고의 기본 수거월(보고 다음 달)이 한도를 넘으면 그다음 달, 그것도 넘으면 또 그다음 달로 넘깁니다</span></li>' +
      '<li><span class="n">4</span><span><b>자유 이동</b> · 카드의 <b>← 2월</b> / <b>2월 →</b> 나 <b>수정</b>으로 옮긴 뒤에는 한도를 넘어도 <b>막지 않고 밀지도 않습니다</b> · 옮긴 달에 그대로 · 보고일자는 그대로</span></li>' +
      '<li><span class="n">5</span><span><b>한도 초과는 경고만</b> · 2027년 1월 수거분부터, 그 달 월 박스(접힌 박스·펼친 박스 모두)가 빨간 <b>초과</b>로 표시되고, 카드에는 <b>170만 초과</b>(성진욱 <b>70만 초과</b>) 배지만 붙습니다</span></li>' +
      '<li><span class="n">6</span><span><b>기준월</b> · 1월(기준월)에는 <b>12월 보고분</b>이 기본으로 들어가고 넘치면 2월로 넘어갑니다(1월 보고는 2월 수거). 12월 실적은 건드리지 않습니다</span></li>' +
      '<li><span class="n">7</span><span><b>보고일 고정 · 수거월 이동</b> · 카드의 <b>보고 12/2</b>는 어느 달로 옮겨도 그대로 남고, 옮기는 것은 <b>수거월</b>뿐입니다. 월간현황 집계도 수거월 기준입니다</span></li>' +
      '</ol>' +
      '<p class="mrro-note">담당자는 위쪽 <b>‘담당자 선택’</b>에서 바꿉니다. 새 보고는 기본 수거월이 넘치면 자동으로 다음 달로 가고, 카드의 <b>←·→</b>나 <b>수정</b>으로 옮긴 뒤에는 그 달에 그대로 둡니다(넘으면 <b>초과</b> 표시만). <b>삭제</b>는 바로 지우고 <b>〔되돌리기〕</b>로 복구합니다 — 하단 검은 바를 아래로 쓸어 내려도 닫힙니다. 보고·거래처 추가는 <b>CRM</b>에서만 합니다. 여기서 옮긴 배정은 ' + (LIVE ? '카드를 옮기면 화면 아래 <b>주황 바</b>가 뜨고, <b>이대로 적용</b>을 누르면 <b>월간현황</b>에 반영됩니다.' : '<b>월간현황</b>에 바로 반영됩니다.') + '</p>' +
      '</details></section>' +
      '</aside>' +
      '</div>' +
      (LIVE
        ? '<p class="mrro-foot"><b>실서버 보고</b>를 그대로 읽습니다 · 카드의 ←·→ 로 옮긴 <b>수거월</b>은 이 기기의 <b>초안</b>(<b>mrplus.rollover.v1.live.draft</b>)에만 쌓이고, 화면 아래 <b>주황 바</b>의 <b>이대로 적용</b>을 눌러야 <b>월간현황</b>에 반영됩니다(<b>mrplus.rollover.v1.live.applied</b>). <b>초기화</b>는 이번에 옮긴 것만 취소하고 이미 적용한 값은 건드리지 않습니다. 실제 보고(DB)·12월 이하 실적은 바뀌지 않습니다. 보고를 고치거나 지우면 원본 보고 수정·삭제 화면이 열립니다.</p>'
        : '<p class="mrro-foot">12월 실적은 건드리지 않고 <b>1월 수거분부터</b> 다룹니다 · 여기서 바꾼 내용은 이 기기(<b>mrplus.rollover.v1</b>)에만 저장되고 실제 보고·일정에는 영향이 없습니다. 월간현황 연동은 화면 안에서만 보이는 미리보기입니다.</p>') +
      '</div>';
  }

  // 담당자 · 한도 · 초과 경고 · 초기화를 한 줄 카드로 압축
  function paintTools(owner, items, limit) {
    var box = $('#mrroTools');
    if (!box) return;
    var key = state.activeMonth || BASE_KEY;
    var st = monthStat(key, items, limit);
    var limited = limitActive(key);
    var overBy = limited ? Math.max(0, st.total - limit) : 0;
    var pending = pendingCount();
    var appliedAt = LIVE ? liveApplied().at : 0;
    function clockText(ms) {
      try {
        return new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
      } catch (e) { return ''; }
    }
    box.innerHTML =
      '<div class="mt-head">' +
      '<span class="mt-who"><b>' + esc(owner) + '</b><em>월 ' + man(limit) + '만</em></span>' +
      (overBy
        ? '<span class="mt-over"><b>' + man(limit) + '만 초과</b> +' + man(overBy) + '만</span>'
        : '<span class="mt-hint">' + monthName(key) + ' 수거 ' + man(st.total) + '만' + (limited ? '' : ' · 한도 미적용') + '</span>') +
      /* 연습 모드에만 남는 헤더 초기화 — 실서버는 하단 주황 바의 [초기화] 로 일원화 */
      (LIVE ? '' : '<button class="mt-reset" type="button" data-mrro-action="reset">초기화</button>') +
      '</div>' +
      (LIVE
        ? '<p class="mt-state' + (pending ? ' pend' : '') + '">' +
          (pending
            ? '카드의 ←·→는 <b>미리보기</b>입니다 · 화면 아래 주황 바에서 <b>이대로 적용</b>'
            : (appliedAt
              ? '<b>월간현황에 반영됨</b> · ' + clockText(appliedAt) + ' 기준 · 실제 보고(DB)는 그대로'
              : '카드의 ←·→로 옮긴 수거월은 <b>이대로 적용</b>을 눌러야 월간현황에 반영됩니다')) +
          '</p>'
        : '');
  }

  /* ===================================================================
     하단 주황 적용 바 — 미반영 변경(pending)이 있을 때만 뜬다
     -------------------------------------------------------------------
     · 평소(미반영 0건)에는 display:none — 화면에 아무 흔적도 없다.
     · 카드를 ←·→ 로 하나라도 옮기는 순간 미반영 N건 · 초기화 · 이대로 적용.
     · 초기화는 이번에 옮긴 초안만 취소하고, 이미 적용해 둔 확정 값은 그대로 둔다.
     =================================================================== */
  function paintApplyBar() {
    var bar = document.getElementById('mrroApplyBar');
    if (!bar) return;
    var n = pendingCount();
    var on = LIVE && n > 0;
    bar.classList.toggle('on', on);
    document.body.classList.toggle('mrro-bar-on', on);
    if (!on) { bar.innerHTML = ''; bar.removeAttribute('data-n'); return; }
    if (bar.getAttribute('data-n') === String(n)) return;   // 같은 내용이면 다시 그리지 않는다(누르는 중 포커스 유지)
    bar.setAttribute('data-n', String(n));
    bar.innerHTML =
      '<span class="mrro-bar-count">미반영 <b>' + n + '건</b></span>' +
      '<button class="mrro-bar-reset" type="button" data-mrro-action="reset-draft">초기화</button>' +
      '<button class="mrro-bar-apply" type="button" data-mrro-action="apply">이대로 적용</button>';
  }

  function paintLog() {
    var ol = $('#mrroLog');
    if (!ol) return;
    var sum = $('#mrroLogSum');
    if (sum) sum.textContent = '배정 결정 로그 (' + state.log.length + ')';
    if (!state.log.length) { ol.innerHTML = '<li class="log-empty">아직 기록이 없습니다.</li>'; return; }
    ol.innerHTML = state.log.map(function (e) {
      return '<li class="' + esc(e.kind || '') + '"><span class="dot"></span><div>' + e.html +
        '<span class="when">' + esc(e.at || '') + '</span></div></li>';
    }).join('');
  }

  function renderDetail(owner, items, limit) {
    var key = state.activeMonth || BASE_KEY;
    var el = $('#mrroHero');
    if (!el) return;
    el.setAttribute('data-month', key);
    el.setAttribute('aria-label', monthName(key) + ' 상세');
    el.innerHTML = monthDetailHtml(key, items, limit);
  }

  function renderBoard() {
    var owner = currentOwner();
    syncRoll(owner);
    var items = ownerItems(owner);
    var limit = limitFor(owner);
    var keys = monthKeys(items);
    if (keys.indexOf(state.activeMonth || BASE_KEY) < 0) {
      var last = keys[keys.length - 1];
      state.activeMonth = (state.activeMonth && last && state.activeMonth > last) ? last : BASE_KEY;
    }
    paintTools(owner, items, limit);
    paintApplyBar();
    var rail = railEl();
    var keep = rail ? rail.scrollLeft : 0;
    railScrollKeep = rail ? keep : null;
    var macc = $('#mrroMacc');
    if (macc) {
      macc.classList.toggle('scrollable', keys.length >= 4);
      macc.setAttribute('aria-label', keys.map(function (k) { return num(k.slice(5, 7)); }).join('·') + '월 한눈에 보기');
      macc.innerHTML = accordionHtml(keys, items, limit, state.activeMonth || BASE_KEY);
    }
    wireRail();
    if (railEl()) { try { railEl().scrollLeft = keep; } catch (e) {} }
    renderDetail(owner, items, limit);
    $$('.rule-lim', $('#plusRollover')).forEach(function (el) { el.textContent = man(limit) + '만'; });
    var rs = $('#mrroRuleSeed'), rf = $('#mrroRuleFill');
    if (rs) rs.textContent = man(Math.min(limit, 1300000)) + '만';
    if (rf) rf.textContent = man(Math.max(0, limit - Math.min(limit, 1300000))) + '만';
    paintLog();
    ensureMiniBar();
    paintMiniBar(items, limit);
    syncMonthly();
    setTimeout(updateRailNav, 60);
  }

  function render() {
    var host = document.getElementById('plusRollover');
    if (!host || !host.isConnected) return;
    clearMovePair();
    if (!host.querySelector('.mrro')) { host.innerHTML = shellHtml(); ensureSheets(); }
    renderBoard();
    initMiniBar();
    if (activeRollover()) setTimeout(function () { centerActiveTab(); }, 80);
    else railNeedsCenter = true;
  }

  function activateMonth(key) {
    var owner = currentOwner();
    var items = ownerItems(owner);
    var limit = limitFor(owner);
    var keys = monthKeys(items);
    if (keys.indexOf(key) < 0) return;
    if (key === state.activeMonth) {
      var same = $('#mrroMacc .mtab.wide');
      if (same) same.focus();
      return;
    }
    state.activeMonth = key;
    // 넓은 탭·좁은 탭의 내용이 서로 다르므로, 달을 바꿀 때 탭을 다시 그린다(내용이 빈 채로 남지 않게)
    var macc = $('#mrroMacc');
    var keep = railEl() ? railEl().scrollLeft : 0;
    railScrollKeep = railEl() ? keep : null;
    if (macc) macc.innerHTML = accordionHtml(keys, items, limit, key);
    wireRail();
    if (railEl()) { try { railEl().scrollLeft = keep; } catch (e) {} }
    renderDetail(owner, items, limit);
    paintTools(owner, items, limit);
    paintMiniBar(items, limit);
    updateRailNav();
    persist();
    centerActiveTab(true);
    setTimeout(updateRailNav, 380);
  }

  function onTabKey(e) {
    var t = e.target && e.target.closest ? e.target.closest('.mtab') : null;
    if (!t) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    var tabs = $$('#mrroMacc .mtab');
    var idx = -1;
    tabs.forEach(function (b, i) { if (b === t) idx = i; });
    var next = tabs[idx + (e.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    activateMonth(next.getAttribute('data-month'));
    var el = $('#mrroMacc .mtab.wide');
    if (el) el.focus();
  }

  /* ---------- 로그 · 저장 ---------- */
  function pushLog(entry) {
    entry.at = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    state.log.unshift(entry);
    if (state.log.length > 10) state.log = state.log.slice(0, 10);
  }

  function placeWord(it) {
    var mk = keyOf(it.date), bk = baseKeyOf(it);
    var rep = '보고 ' + reportShort(it) + ' 그대로';
    if (mk > bk) return '수거 ' + monthNo(mk) + '월로 옮김 (' + rep + ')';
    if (mk < bk) return '수거 ' + monthNo(mk) + '월로 당김 (' + rep + ')';
    return '보고 다음 달 수거 ' + monthNo(mk) + '월 (' + rep + ')';
  }

  function persist() {
    if (LIVE) {
      var ov = {};
      state.items.forEach(function (it) {
        if (!it.manual) return;
        var mk = keyOf(it.date), bk = keyOf(it.baseDate || it.date);
        if (mk && mk !== bk) ov[it.id] = mk;
      });
      saveLiveOverrides(ov);
      try {
        store.set(META_KEY, JSON.stringify({
          v: DATA_V, live: 1, owner: currentOwner(), seq: state.seq, ids: [],
          log: state.log.slice(0, 10), activeMonth: state.activeMonth || currentKey()
        }));
      } catch (e) {}
      return;
    }
    var ids = [];
    state.items.forEach(function (it) {
      store.set(NS + '.item.' + it.id, JSON.stringify(it));
      knownIds[it.id] = true;
      ids.push(it.id);
    });
    Object.keys(knownIds).forEach(function (id) {
      if (ids.indexOf(id) < 0) { store.del(NS + '.item.' + id); delete knownIds[id]; }
    });
    store.set(META_KEY, JSON.stringify({
      v: DATA_V, owner: currentOwner(), seq: state.seq, ids: ids, log: state.log.slice(0, 10),
      activeMonth: state.activeMonth || BASE_KEY
    }));
  }

  /* ===================================================================
     실서버 데이터 — /api/reports 보고를 그대로 카드로 읽는다
     -------------------------------------------------------------------
     · 보고일·금액·품목·지점은 저장된 값 그대로. 카드가 보여 주는 수거월만
       DB의 collectionYear/Month를 쓴다(없으면 보고 다음 달).
     · 카드의 ←·→ 로 옮긴 수거월은 이 기기(LIVE_OV_KEY)에만 저장한다.
       실제 보고(collectionMonth)와 12월 이하 실적은 바꾸지 않는다.
     =================================================================== */
  function liveReports() {
    var list = Array.isArray(window.reports) ? window.reports : [];
    return list.filter(function (r) {
      return r && r.id && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) &&
        String(r.id).indexOf('plus-ro-') !== 0 &&
        (OWNERS.length === 0 || OWNERS.indexOf(String(r.owner || '')) >= 0);
    });
  }
  /* 저장된 조정 맵 읽기 — { 보고id: 'YYYY-MM' } 형식과 { v, at, map } 형식을 모두 받는다 */
  function readMap(key) {
    try {
      var raw = store.get(key);
      var v = raw ? JSON.parse(raw) : null;
      if (v && v.map && typeof v.map === 'object') v = v.map;
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }
  /* 초안(미리보기) — 카드의 ←·→ 로 옮긴 수거월은 여기에만 쌓이고 월간현황은 아직 그대로다 */
  function liveOverrides() {
    if (!LIVE) return {};
    var map = readMap(LIVE_DRAFT_KEY);
    if (!Object.keys(map).length) map = readMap(LIVE_OV_KEY);   // 예전 키에 남은 조정을 이어 받는다
    return map;
  }
  function saveLiveOverrides(map) {
    var body = JSON.stringify(map || {});
    try { store.set(LIVE_DRAFT_KEY, body); store.set(LIVE_OV_KEY, body); } catch (e) {}
  }
  /* 확정 — ‘이대로 설정’을 눌렀을 때만 바뀐다. 월간현황(app.js)은 이 값만 읽는다 */
  function liveApplied() {
    var v = readMap(LIVE_APPLIED_KEY);
    var at = 0;
    try {
      var raw = store.get(LIVE_APPLIED_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      at = parsed && parsed.at ? Number(parsed.at) || 0 : 0;
    } catch (e) { at = 0; }
    return { map: v, at: at };
  }
  function saveLiveApplied(map, at) {
    try {
      store.set(LIVE_APPLIED_KEY, JSON.stringify({ v: 1, at: at || Date.now(), map: map || {} }));
    } catch (e) {}
  }
  /* 수거월은 2026-01(기준월) 이후만 다룬다 — 12월 이하 실적은 어떤 경우에도 건드리지 않는다 */
  function cleanMap(map) {
    var out = {};
    Object.keys(map || {}).forEach(function (id) {
      var k = String(map[id] || '');
      if (/^\d{4}-\d{2}$/.test(k) && k >= BASE_KEY) out[String(id)] = k;
    });
    return out;
  }
  /* 초안과 확정이 다른 건수 = 월간현황에 아직 반영되지 않은 조정 */
  function pendingCount() {
    if (!LIVE) return 0;
    var d = cleanMap(liveOverrides()), a = cleanMap(liveApplied().map), n = 0;
    Object.keys(d).forEach(function (id) { if (a[id] !== d[id]) n += 1; });
    Object.keys(a).forEach(function (id) { if (!Object.prototype.hasOwnProperty.call(d, id)) n += 1; });
    return n;
  }
  function liveBaseKey(r) {
    var y = Number(r.collectionYear), m = Number(r.collectionMonth);
    if (y >= 2000 && m >= 1 && m <= 12) return y + '-' + pad2(m);
    return shiftMonth(keyOf(r.date), 1);
  }
  function liveItems() {
    var ov = liveOverrides();
    var seq = 0;
    var rows = liveReports().map(function (r) {
      seq += 1;
      var day = dayOf(r.date);
      var base = liveBaseKey(r);
      var moved = ov[String(r.id)];
      var mk = /^\d{4}-\d{2}$/.test(String(moved || '')) ? String(moved) : base;
      return {
        id: String(r.id), seq: seq, owner: String(r.owner || ''),
        reportDate: r.date, entered: r.date,
        date: makeDate(mk, day), baseDate: makeDate(base, day),
        auto: false, manual: mk !== base,
        amount: num(r.amount), type: r.type || '신규',
        product: r.product || '', client: r.client || '',
        branch: String(r.branchName || '').replace(/\s*지점$/, ''), detail: ''
      };
    });
    rows.sort(function (a, b) {
      return (a.reportDate < b.reportDate ? -1 : a.reportDate > b.reportDate ? 1 : 0) || (a.seq - b.seq);
    });
    return rows;
  }
  function loadLive() {
    state.items = liveItems();
    var meta = null;
    try { meta = JSON.parse(store.get(META_KEY) || 'null'); } catch (e) { meta = null; }
    state.log = meta && Array.isArray(meta.log) ? meta.log : [{
      kind: 'seed', at: '기준',
      html: '실서버 보고 <b>' + state.items.length + '건</b>을 그대로 불러왔습니다 · 수거월은 저장된 값 그대로'
    }];
    var sel = document.getElementById('owner');
    var cur = sel && sel.value ? String(sel.value).trim() : '';
    state.owner = OWNERS.indexOf(cur) >= 0 ? cur : (OWNERS.indexOf(String((meta && meta.owner) || '')) >= 0 ? meta.owner : DEFAULT_OWNER);
    state.seq = state.items.length;
    var keys = monthKeys(state.items);
    var keep = meta && /^\d{4}-\d{2}$/.test(String(meta.activeMonth || '')) ? String(meta.activeMonth) : '';
    /* 처음 열 때는 언제나 이번 달(현재월)을 펼치고 그 달을 가운데에 놓는다 */
    var nowKey = currentKey();
    state.activeMonth = keys.indexOf(nowKey) >= 0 ? nowKey
      : (keys.indexOf(keep) >= 0 ? keep : (keys[keys.length - 1] || BASE_KEY));
    var owners = {};
    state.items.forEach(function (i) { if (i.owner) owners[i.owner] = true; });
    Object.keys(owners).forEach(function (o) { syncRoll(o); });
    return true;
  }
  /* 보고가 새로 들어오거나 고쳐지면 카드만 다시 읽는다(저장해 둔 수동 이동은 그대로 얹는다) */
  function refreshLive() {
    if (!LIVE) return;
    var activeMonth = state.activeMonth;
    state.items = liveItems();
    state.seq = state.items.length;
    state.activeMonth = activeMonth;
    var owners = {};
    state.items.forEach(function (i) { if (i.owner) owners[i.owner] = true; });
    Object.keys(owners).forEach(function (o) { syncRoll(o); });
    if (activeRollover()) render();
  }

  function load() {
    if (LIVE) return loadLive();
    var raw = store.get(META_KEY);
    if (!raw) return false;
    var meta;
    try { meta = JSON.parse(raw); } catch (e) { return false; }
    if (!meta || meta.v !== DATA_V) { store.clearAll(); return false; }   // 보고+1개월 규칙 전 기록은 비운다
    var items = [];
    (meta.ids || []).forEach(function (id) {
      var r = store.get(NS + '.item.' + id);
      if (!r) return;
      try {
        var it = JSON.parse(r);
        if (it && it.id) items.push(it);
      } catch (e) {}
    });
    state.owner = OWNERS.indexOf(meta.owner) >= 0 ? meta.owner : DEFAULT_OWNER;
    state.items = items;
    state.log = Array.isArray(meta.log) ? meta.log : [];
    state.seq = num(meta.seq) || items.length;
    state.activeMonth = /^\d{4}-\d{2}$/.test(meta.activeMonth || '') ? meta.activeMonth : BASE_KEY;
    knownIds = {};
    items.forEach(function (i) {
      knownIds[i.id] = true;
      if (!i.reportDate) i.reportDate = i.entered || i.date;   // 예전 기록 이전(migration)
      i.entered = i.reportDate;                                // entered 는 보고일자의 별칭
      if (!i.branch || !i.detail) {
        var m = sampleMeta()[String(i.client || '').replace(/\s+/g, '')];
        if (m) { if (!i.branch) i.branch = m.branch; if (!i.detail) i.detail = m.detail; }
      }
      if (!i.branch) i.branch = '';
      if (!i.detail) i.detail = '';
      /* 예전 기록의 뭉뚱그린 품목값('3제'·'클로르')을 실제 품목 목록으로 올린다 */
      var expanded = pNamesOf(i.product).join(', ');
      if (expanded) i.product = expanded;
    });
    var owners = {};
    items.forEach(function (i) { owners[i.owner] = true; });
    Object.keys(owners).forEach(function (o) { syncRoll(o); });
    return true;
  }

  /* 실제 영업 현장형 샘플 — [보고월(기준월 기준 상대), 일, 거래처, 지점, 품목, 금액(만원), 구분, 상세 내용]
     보고월 0 = 2025년 12월 · 1 = 2026년 1월 · 2 = 2026년 2월 (기본 수거월 = 보고월 + 1개월 → 2026년 1·2·3월 수거)
     보고일자(월·일)는 이 값 그대로 고정되고, 이월·앞당김으로 바뀌는 것은 수거월뿐이다. */
  var SAMPLES = {
    '성진욱': [
      [0, 3, '문산연세치과의원', '파주', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 25, '신규', '아목시스·록소·모사 3제 + 클로르 100ml · 초도 샘플 + 종이컵 1박스 지원 · 체어 3대'],
      [0, 6, '새이치과의원', '일산', '클로르 100ml', 15, '신규', '클로르헥시딘 100ml 단독 세팅 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 원장 1명'],
      [0, 9, '올곧은치과의원', '일산', '클로르 15ml', 2, '매출증대', '클로르 15ml 소량 처방 · 샘플 클로르 10병 지원 · 통계 수거 완료'],
      [0, 12, '새이다온치과의원', '은평', '클로르 100ml', 15, '신규', '클로르 100ml 세팅 · 매달 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 16, '서울열린치과의원', '은평', '클로르 15ml', 2, '매출증대', '클로르 15ml · 월 1회 물티슈·종이컵 지원 · 기존 처방 유지 확인'],
      [0, 20, '서울디아치과의원', '파주', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 매달 종이컵 1박스 지원 · 스텝 3명 교육'],
      [0, 23, '리더스함치과', '고양', '아목시스, 록소리펜, 모사프리', 10, '매출증대', '아목시스·록소·모사 3제 · 격월 물티슈 1박스 지원 · 체어 2대'],
      [0, 27, '하트온치과의원', '일산', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 25, '신규', '3제 + 클로르 100ml · 초도 샘플 클로르 30병 지원 · EMR 처방버튼 세팅'],
      [1, 4, '365다정한치과의원', '고양', '아목시스, 록소리펜, 모사프리', 25, '신규', '아목시스·록소·모사 3제 · 초도 샘플 + 종이컵 1박스 지원 · 원장 2명'],
      [1, 7, '리빙스톤치과의원', '덕양', '클로르 100ml', 10, '매출증대', '클로르 100ml 2통 · 매달 종이컵 1박스 지원 · 통계 수거 약속'],
      [1, 11, '프라임치과', '일산', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 월 1회 물티슈·종이컵 지원 · 3주 뒤 재방문'],
      [1, 14, '은평연세치과의원', '은평', '아목시스, 록소리펜, 모사프리', 15, '신규', '3제 세팅 · 매달 종이컵 1박스 지원 · 오스템에서 전환'],
      [1, 18, '서울수치과', '은평', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 샘플 클로르 10병 지원 · 월 2만 원 유지'],
      [2, 5, '탄현연세치과의원', '일산', '아목시스, 록소리펜, 모사프리', 25, '신규', '아목시스·록소·모사 3제 · 판촉물 15% 지원 · 체어 4대'],
      [2, 9, '일산미소치과의원', '일산', '클로르 100ml', 15, '매출증대', '클로르 100ml · 매달 종이컵 1박스 지원'],
      [2, 16, '덕양예치과의원', '덕양', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 10, '신규', '3제 + 클로르 100ml · 매달 종이컵 1박스 지원 · 원장 1명'],
      [2, 24, '화정서울치과의원', '고양', '클로르 100ml', 10, '매출증대', '클로르 100ml 2통 · 격월 물티슈 1박스 지원 · 통계 수거 완료'],
    ],
    '김무영': [
      [0, 2, '행복한미소치과의원', '노원', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '신규', '3제 + 클로르 100ml · 초도 샘플 클로르 30병 지원 · 체어 5대'],
      [0, 5, '정대인치과의원', '노원', '클로르 100ml', 10, '매출증대', '클로르 100ml 2통 · 격월 물티슈 1박스 지원 · 통계 수거 약속'],
      [0, 7, '이재호치과의원', '도봉', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '아목시스·록소·모사 3제 + 클로르 100ml · 10% 판촉물 + 샘플 20개 지원 · 원장 2명'],
      [0, 10, '다솜치과의원', '도봉', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 샘플 클로르 10병 지원 · 스텝 2명'],
      [0, 13, '리더스치과의원', '중랑', '아목시스, 록소리펜, 모사프리', 30, '매출증대', '3제 전환 · 매달 종이컵 1박스 지원 · 체어 4대 · EMR 세팅'],
      [0, 15, '정미치과의원', '중랑', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원'],
      [0, 18, '그린치과', '의정부', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 월 1회 물티슈·종이컵 지원 · 월 2만 원 유지'],
      [0, 21, '연세위드치과의원', '의정부', '클로르 100ml', 15, '신규', '클로르 100ml 세팅 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 24, '지티치과의원', '별내', '아목시스, 록소리펜, 모사프리', 25, '매출증대', '아목시스·록소·모사 3제 · 매달 종이컵 1박스 지원 · 체어 3대'],
      [1, 3, '화평치과의원', '별내', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 매달 종이컵 1박스 지원 · 원장 1명'],
      [1, 6, '미래치과의원', '노원', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 60, '매출증대', '3제 + 클로르 100ml · 체어 6대 · 판촉물 지원'],
      [1, 12, '굿모닝치과의원', '도봉', '아목시스, 록소리펜, 모사프리', 30, '신규', '3제 세팅 · 초도 샘플 + 종이컵 1박스 지원 · 스텝 4명 교육'],
      [1, 19, '별내연세치과의원', '별내', '아목시스, 록소리펜, 모사프리', 25, '신규', '아목시스·록소·모사 3제 · 판촉물 15% 지원 · 원장 2명'],
      [2, 5, '의정부미소치과의원', '의정부', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 120, '신규', '3제 + 클로르 100ml · 10% 판촉물 + 샘플 20개 지원 · 체어 8대 풀세팅'],
      [2, 11, '노원편한치과의원', '노원', '클로르 100ml', 15, '매출증대', '클로르 100ml 3통 · 매달 종이컵 1박스 지원 · 통계 수거 약속'],
      [2, 19, '중랑서울치과의원', '중랑', '아목시스, 록소리펜, 모사프리', 25, '신규', '3제 세팅 · 판촉물 15% 지원 · 오스템에서 전환'],
    ],
    '김태홍': [
      [0, 2, '이안치과의원', '원주', '클로르 100ml', 10, '신규', '클로르 100ml 2통 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 스텝 2명'],
      [0, 4, '박정제치과의원', '원주', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원 · 체어 5대'],
      [0, 7, '그레이스치과의원', '원주', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 샘플 클로르 10병 지원 · 월 2만 원 유지'],
      [0, 9, '마음심는치과의원', '원주', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 12, '원주365안심플란트치과의원', '원주', '아목시스, 록소리펜, 모사프리', 45, '신규', '아목시스·록소·모사 3제 · 판촉물 15% + 샘플 10개 지원 · 체어 6대'],
      [0, 15, '신호드림치과의원', '이천', '아목시스, 록소리펜, 모사프리', 30, '매출증대', '3제 전환 · 판촉물 15% 지원 · EMR 처방버튼 세팅'],
      [0, 18, '건강한치과의원', '이천', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 샘플 클로르 10병 지원 · 2주 뒤 재방문'],
      [0, 22, '뉴욕미치과의원', '이천', '클로르 100ml', 15, '매출증대', '클로르 100ml 2통 · 격월 물티슈 1박스 지원 · 통계 수거'],
      [0, 26, '대관령치과의원', '강릉', '아목시스, 록소리펜, 모사프리', 30, '신규', '3제 세팅 · 초도 샘플 + 종이컵 1박스 지원 · 원장 1명 · 체어 3대'],
      [1, 3, '상쾌한치과의원', '안성', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 스텝 3명'],
      [1, 6, '하나로치과의원', '안성', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 60, '매출증대', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원'],
      [1, 11, '이천중앙치과의원', '이천', '아목시스, 록소리펜, 모사프리', 45, '신규', '아목시스·록소·모사 3제 · 처방량 15% 판촉물 지원 · 체어 5대'],
      [1, 18, '광주미소치과의원', '광주', '아목시스, 록소리펜, 모사프리', 25, '신규', '3제 세팅 · 판촉물 15% 지원 · 원장 2명'],
      [2, 4, '안성연세치과의원', '안성', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 60, '신규', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원 · 체어 7대'],
      [2, 12, '원주한빛치과의원', '원주', '클로르 100ml', 15, '매출증대', '클로르 100ml 3통 · 격월 물티슈 1박스 지원 · 통계 수거 약속'],
      [2, 20, '강원365치과', '강릉', '아목시스, 록소리펜, 모사프리', 30, '신규', '3제 세팅 · 초도 샘플 + 종이컵 1박스 지원 · EMR 버튼 세팅'],
    ],
    '이승엽': [
      [0, 2, '지앤미치과의원', '금천', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '신규', '아목시스·록소·모사 3제 + 클로르 100ml · 초도 샘플 클로르 30병 지원 · 체어 4대'],
      [0, 3, '함께하는치과의원', '광명', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 원장 2명 · 처방량 15% 판촉물 지원'],
      [0, 5, '강남더블유치과의원', '강남', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 샘플 클로르 10병 지원 · 월 2만 원 유지'],
      [0, 6, '더밝은치과의원', '안산', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 월 1회 물티슈·종이컵 지원 · 3주 뒤 재방문'],
      [0, 8, '서울이좋은치과의원', '서초', '클로르 100ml', 15, '매출증대', '클로르 100ml 2통 · 매달 종이컵 1박스 지원 · 통계 수거 약속'],
      [0, 9, '서초부부치과의원', '서초', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 매달 종이컵 1박스 지원 · 스텝 3명 교육'],
      [0, 12, '연세스마일치과의원', '동작', '아목시스, 록소리펜, 모사프리', 25, '매출증대', '3제 전환 · 매달 종이컵 1박스 지원 · EMR 처방버튼 세팅'],
      [0, 14, '클리어치과의원', '관악', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '신규', '3제 + 클로르 100ml · 초도 샘플 클로르 30병 지원 · 체어 5대'],
      [0, 16, '박건배치과의원', '서초', '클로르 100ml', 2, '매출증대', '클로르 100ml 단독 처방 · 월 1회 물티슈·종이컵 지원 · 5번 방문 후 전환'],
      [0, 19, '예스플러스치과의원', '관악', '클로르 100ml', 15, '신규', '클로르 100ml 세팅 · 매달 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 21, '매화치과의원', '관악', '아목시스, 록소리펜, 모사프리', 25, '매출증대', '아목시스·록소·모사 3제 · 매달 종이컵 1박스 지원'],
      [0, 23, '연성치과의원', '시흥', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 10% 판촉물 + 샘플 20개 지원 · 체어 6대'],
      [1, 3, '서초미소치과의원', '서초', '아목시스, 록소리펜, 모사프리', 25, '신규', '3제 세팅 · 초도 샘플 클로르 30병 지원 · 원장 2명 · 스텝 3명 교육'],
      [1, 6, '동작예치과의원', '동작', '클로르 100ml', 15, '매출증대', '클로르 100ml 3통 · 매달 종이컵 1박스 지원 · 통계 수거 완료'],
      [1, 11, '사당편한치과의원', '동작', '아목시스, 록소리펜, 모사프리', 30, '신규', '아목시스·록소·모사 3제 · 초도 샘플 + 종이컵 1박스 지원 · 체어 4대'],
      [1, 17, '흑석서울치과의원', '동작', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '매출증대', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원'],
      [2, 4, '보라매치과의원', '동작', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 처방량 15% 판촉물 지원 · 체어 6대 · EMR 버튼 세팅'],
      [2, 10, '신림스마일치과의원', '관악', '아목시스, 록소리펜, 모사프리', 25, '신규', '아목시스·록소·모사 3제 · 초도 샘플 + 종이컵 1박스 지원 · 원장 2명'],
      [2, 18, '봉천연세치과의원', '관악', '클로르 100ml', 10, '매출증대', '클로르 100ml 2통 · 격월 물티슈 1박스 지원 · 통계 수거'],
      [2, 25, '낙성대치과의원', '관악', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 판촉물 15% + 샘플 10개 지원 · 체어 5대'],
    ],
    '제성규': [
      [0, 3, '임치과의원', '강동', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '신규', '3제 + 클로르 100ml · 초도 샘플 클로르 30병 지원 · 체어 4대'],
      [0, 6, '부부치과의원', '강동', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 판촉물 15% + 샘플 10개 지원 · 원장 2명'],
      [0, 8, '강동본치과의원', '강동', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 월 1회 물티슈·종이컵 지원 · 월 2만 원 유지'],
      [0, 11, '연세다정한치과교정과치과의원', '송파', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 매달 종이컵 1박스 지원 · 교정과 세팅'],
      [0, 14, '공선식치과의원', '송파', '아목시스, 록소리펜, 모사프리', 45, '신규', '아목시스·록소·모사 3제 · 처방량 15% 판촉물 지원 · 체어 6대'],
      [0, 17, '박태수치과의원', '송파', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '매출증대', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원'],
      [0, 20, '연세웰치과의원', '성남', '클로르 100ml', 15, '신규', '클로르 100ml 세팅 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 23, '최성호치과의원', '성남', '클로르 15ml', 2, '매출증대', '클로르 15ml · 월 1회 물티슈·종이컵 지원 · 기존 처방 유지 확인'],
      [0, 27, '퍼스트치과의원', '동대문', '아목시스, 록소리펜, 모사프리', 25, '신규', '3제 세팅 · 판촉물 15% 지원 · 원장 1명 · 체어 3대'],
      [1, 4, '솔트치과의원', '동대문', '클로르 100ml', 10, '매출증대', '클로르 100ml 2통 · 매달 종이컵 1박스 지원 · 통계 수거'],
      [1, 9, '코엑스제치과의원', '삼성', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '신규', '3제 + 클로르 100ml · 판촉물 15% 지원 · 체어 4대'],
      [1, 16, '이튼치과의원', '잠실', '아목시스, 록소리펜, 모사프리', 30, '신규', '3제 세팅 · 판촉물 15% 지원 · EMR 버튼 세팅'],
      [1, 23, '잠실연세치과의원', '잠실', '아목시스, 록소리펜, 모사프리', 45, '매출증대', '3제 전환 · 체어 6대 · 판촉물 지원'],
      [2, 5, '성남미소치과의원', '성남', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 판촉물 15% + 샘플 10개 지원 · 원장 2명'],
      [2, 13, '강동예치과의원', '강동', '클로르 100ml', 15, '신규', '클로르 100ml 2통 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 스텝 3명 교육'],
      [2, 21, '동대문서울치과의원', '동대문', '아목시스, 록소리펜, 모사프리', 30, '매출증대', '3제 전환 · 판촉물 15% 지원 · 통계 수거 약속'],
    ],
    '송진영': [
      [0, 2, '아크치과의원 구강악안면외과', '종로', '클로르 100ml', 10, '신규', '클로르 100ml 2통 · 매달 종이컵 1박스 지원 · 구강외과 세팅'],
      [0, 5, '이안맨하튼치과의원', '마포', '아목시스, 록소리펜, 모사프리', 45, '신규', '아목시스·록소·모사 3제 · 처방량 15% 판촉물 지원 · 체어 5대'],
      [0, 7, '토마스케네디치과의원', '마포', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '매출증대', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원'],
      [0, 10, '연세레이치과의원', '성북', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 월 1회 물티슈·종이컵 지원 · 2주 뒤 재방문'],
      [0, 13, '사과나무치과의원', '성북', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 판촉물 15% + 샘플 10개 지원 · 원장 2명 · 체어 6대'],
      [0, 16, '손윤희치과의원', '종로', '아목시스, 록소리펜, 모사프리', 30, '매출증대', '3제 전환 · 매달 종이컵 1박스 지원 · EMR 처방버튼 세팅'],
      [0, 19, '서울온치과의원', '종로', '클로르 100ml', 15, '신규', '클로르 100ml 세팅 · 매달 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 22, '서울비케이치과의원', '서대문', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 샘플 클로르 10병 지원 · 월 2만 원 유지'],
      [0, 26, '미치과의원', '마포', '아목시스, 록소리펜, 모사프리', 25, '신규', '3제 세팅 · 초도 샘플 클로르 30병 지원 · 스텝 2명 교육'],
      [1, 3, '스마일라인치과의원', '마포', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 초도 샘플 클로르 10병 + 종이컵 1박스 지원 · 원장 1명'],
      [1, 8, '프라임치과', '논현', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 60, '매출증대', '3제 + 클로르 100ml · 체어 7대 · 판촉물 지원'],
      [1, 14, '문제원치과의원', '성북', '아목시스, 록소리펜, 모사프리', 30, '신규', '3제 세팅 · 초도 샘플 클로르 30병 지원 · 체어 4대'],
      [1, 20, '성북미소치과의원', '성북', '아목시스, 록소리펜, 모사프리', 45, '신규', '아목시스·록소·모사 3제 · 판촉물 15% + 샘플 10개 지원 · 원장 2명'],
      [1, 26, '마포연세치과의원', '마포', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 25, '매출증대', '3제 + 클로르 100ml · 판촉물 15% 지원 · 통계 수거 약속'],
      [2, 6, '종로한빛치과의원', '종로', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 10% 판촉물 + 샘플 20개 지원 · 체어 6대'],
      [2, 14, '논현예치과의원', '논현', '클로르 100ml', 15, '매출증대', '클로르 100ml 3통 · 격월 물티슈 1박스 지원 · 통계 수거'],
      [2, 23, '삼성서울치과의원', '삼성', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 처방량 15% 판촉물 지원 · 원장 2명 · 체어 5대'],
    ],
    '이현욱': [
      [0, 2, '부평서울치과의원', '부평', '아목시스, 록소리펜, 모사프리', 100, '신규', '아목시스·록소·모사 3제 · 10% 판촉물 + 샘플 20개 지원 · 체어 8대 풀세팅'],
      [0, 3, '두리치과의원', '부평', '아목시스, 록소리펜, 모사프리', 45, '신규', '3제 세팅 · 10% 판촉물 + 샘플 20개 지원 · 원장 2명'],
      [0, 4, '365봄플란트치과의원', '부평', '클로르 100ml', 10, '매출증대', '클로르 100ml 2통 · 격월 물티슈 1박스 지원 · 통계 수거'],
      [0, 7, '더센트럴치과의원', '인천', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 월 1회 물티슈·종이컵 지원 · 3주 뒤 재방문'],
      [0, 9, '검단중앙치과의원', '검단', '클로르 100ml', 15, '신규', '클로르 100ml 세팅 · 매달 종이컵 1박스 지원 · 문전 약국 사입 요청'],
      [0, 12, '하나플란트치과의원', '검단', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 30, '매출증대', '3제 + 클로르 100ml · 매달 종이컵 1박스 지원 · 체어 5대'],
      [0, 15, '이로움치과의원', '김포', '아목시스, 록소리펜, 모사프리', 25, '신규', '아목시스·록소·모사 3제 · 판촉물 15% 지원 · 원장 1명'],
      [0, 18, '이사랑치과의원', '김포', '클로르 15ml', 2, '매출증대', '클로르 15ml 단독 · 월 1회 물티슈·종이컵 지원 · 월 2만 원 유지'],
      [0, 21, '365봄치과의원', '부천', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 판촉물 15% + 샘플 10개 지원 · 체어 6대'],
      [0, 25, '조은치과의원', '부천', '클로르 100ml', 10, '신규', '클로르 100ml 1통 · 매달 종이컵 1박스 지원 · 스텝 3명 교육'],
      [1, 3, '이종석치과의원', '인천', '클로르 100ml', 15, '매출증대', '클로르 100ml 3통 · 매달 종이컵 1박스 지원 · 통계 수거 약속'],
      [1, 7, '우리들치과', '남동', '아목시스, 록소리펜, 모사프리', 30, '신규', '3제 세팅 · 초도 샘플 클로르 30병 지원 · 체어 4대'],
      [1, 13, '승치과', '인천', '클로르 15ml', 2, '신규', '클로르 15ml 맛보기 · 샘플 클로르 10병 지원 · 2주 뒤 재방문'],
      [1, 19, '부천연세치과의원', '부천', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 60, '매출증대', '3제 + 클로르 100ml · 처방량 15% 판촉물 지원'],
      [1, 25, '김포미소치과의원', '김포', '아목시스, 록소리펜, 모사프리', 25, '신규', '3제 세팅 · 초도 샘플 클로르 30병 지원 · 원장 2명'],
      [2, 6, '인천한빛치과의원', '인천', '아목시스, 록소리펜, 모사프리, 클로르 100ml', 45, '신규', '3제 + 클로르 100ml · 판촉물 15% + 샘플 10개 지원 · 체어 6대'],
      [2, 15, '남동예치과의원', '남동', '클로르 100ml', 15, '매출증대', '클로르 100ml 2통 · 격월 물티슈 1박스 지원 · 통계 수거'],
    ],
  };

  function sampleRowsFor(owner) { return SAMPLES[owner] || []; }
  /* 예전에 기기에 저장된 샘플 기록에는 지점·상세가 없다 — 이름이 같은 샘플에서 채워 넣는다 */
  var SAMPLE_META = null;
  function sampleMeta() {
    if (SAMPLE_META) return SAMPLE_META;
    SAMPLE_META = {};
    Object.keys(SAMPLES).forEach(function (o) {
      SAMPLES[o].forEach(function (r) {
        var k = String(r[2]).replace(/\s+/g, '');
        if (!SAMPLE_META[k]) SAMPLE_META[k] = { branch: r[3], detail: r[7] };
      });
    });
    return SAMPLE_META;
  }
  function sampleTotalCount() {
    return Object.keys(SAMPLES).reduce(function (n, o) { return n + SAMPLES[o].length; }, 0);
  }
  function seedTotal(owner) {
    return sampleRowsFor(owner).reduce(function (n, r) { return n + num(r[5]) * 10000; }, 0);
  }

  // 한 담당자의 2025년 12월~2026년 2월 보고 샘플을 넣는다(그 담당자의 기존 연습 기록은 교체).
  //   보고가 들어올 때의 규칙 그대로 — 기본 수거월(보고 다음 달)이 한도를 넘으면 그다음 달로 넘긴다.
  function seedRows(owner) {
    state.items = state.items.filter(function (i) { return i.owner !== owner; });
    sampleRowsFor(owner).forEach(function (r) {
      var key = shiftMonth(BASE_KEY, r[0] - 1);
      var day = key + '-' + pad2(r[1]);
      var amount = num(r[5]) * 10000;
      var colKey = autoColKey(owner, day, amount);          // 한도가 남는 첫 달로 자동 이월
      state.seq += 1;
      state.items.push({
        id: 's' + state.seq.toString(36) + Math.random().toString(36).slice(2, 6),
        seq: state.seq, owner: owner,
        reportDate: day, entered: day, date: makeDate(colKey, r[1]),
        auto: colKey !== shiftMonth(key, 1),
        amount: amount, type: r[6], product: r[4], client: r[2],
        branch: r[3], detail: r[7]
      });
    });
    syncRoll(owner);
  }

  /* 새 보고 1건 등록 — 여기가 ‘처음 보고’가 들어오는 유일한 자동 규칙 자리다.
     기본 수거월(보고 다음 달)이 이미 한도면 그다음 달, 그것도 넘치면 또 그다음 달로 넣는다. */
  function addReport(row) {
    if (!row) return null;
    var reportDate = String(row.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return null;
    if (row.id && byId(row.id)) return byId(row.id);
    var owner = OWNERS.indexOf(String(row.owner || '')) >= 0 ? String(row.owner) : currentOwner();
    var amount = num(row.amount);
    var baseKey = shiftMonth(keyOf(reportDate), 1);
    var colKey = autoColKey(owner, reportDate, amount, row.id);
    state.seq += 1;
    var it = {
      id: row.id || ('r' + state.seq.toString(36) + Math.random().toString(36).slice(2, 6)),
      seq: state.seq, owner: owner,
      reportDate: reportDate, entered: reportDate, date: makeDate(colKey, dayOf(reportDate)),
      auto: colKey !== baseKey,
      amount: amount, type: row.type || '신규',
      product: row.product || '', client: row.client || '',
      branch: row.branch || '', detail: row.detail || '', memo: row.memo || ''
    };
    state.items.push(it);
    syncRoll(owner);
    pushLog({
      kind: it.auto ? 'over' : 'add',
      html: '<b>' + esc(it.client) + '</b> ' + man(it.amount) + '만 · 보고 ' + reportShort(it) + ' → 수거 ' + colMonthOf(it) + '월' +
        (it.auto ? ' (기본 ' + retMonthOf(it) + '월이 한도 ' + man(limitFor(owner)) + '만 초과라 자동 이월)' : ' (기본 수거월)')
    });
    persist();
    if (activeRollover()) render();
    return it;
  }
  // 새 보고를 다른 화면(CRM 저장 등)에서 넘길 때 쓰는 입구 — 자동 이월 배정이 여기서 일어난다
  window.MRRO = window.MRRO || {};
  window.MRRO.addReport = addReport;
  window.MRRO.refresh = function () { refreshLive(); };
  window.MRRO.autoColKey = autoColKey;
  /* 검증·다른 화면에서 읽기 위한 공개 — 초안/확정 맵과 미반영 건수 */
  window.MRRO.draft = function () { return cleanMap(liveOverrides()); };
  window.MRRO.applied = function () { return cleanMap(liveApplied().map); };
  window.MRRO.pending = function () { return pendingCount(); };
  window.MRRO.apply = function () { applyDraft(); };
  window.MRRO.centerMonth = function () { centerActiveTab(); };

  function seed() {
    if (LIVE) { loadLive(); return; }
    state.items = [];
    state.log = [];
    state.seq = 0;
    state.activeMonth = BASE_KEY;
    knownIds = {};
    OWNERS.forEach(function (o) { seedRows(o); });
    state.log = [{
      kind: 'seed',
      html: '기초 데이터 · 담당자 ' + OWNERS.length + '명 · 2025년 12월~2026년 2월 보고 <b>' + state.items.length + '건</b>',
      at: '기준'
    }];
    persist();
  }

  function seedExample() {
    if (LIVE) { toast('실서버 보고를 그대로 쓰고 있습니다 · 예시는 넣지 않습니다'); return; }
    var owner = currentOwner();
    if (ownerItemsOf(owner).length) { toast('이미 보고가 있습니다 · 새 보고는 CRM에서 넣습니다'); return; }
    captureUndo();
    seedRows(owner);
    pushLog({ kind: 'seed', html: '<b>' + esc(owner) + '</b> 2025년 12월~2026년 2월 예시 ' + man(seedTotal(owner)) + '만 원을 채웠습니다' });
    persist();
    render();
    toastAction(owner + ' · 2025년 12월~2026년 2월 예시 ' + man(seedTotal(owner)) + '만 원을 채웠습니다', '되돌리면 이전 상태로 돌아갑니다');
  }

  /* ---------- 추가 · 수정 · 이동 ---------- */
  function ownerItemsOf(owner) {
    return state.items.filter(function (i) { return i.owner === owner; });
  }

  function moveItem(id, dir) {
    var it = byId(id);
    if (!it) return;
    var fromKey = keyOf(it.date);
    if (dir < 0 && fromKey <= floorKey()) return;
    captureUndo();
    var toKey = shiftMonth(fromKey, dir);
    if (!it.reportDate) it.reportDate = it.entered || it.date;
    it.entered = it.reportDate;
    it.date = makeDate(toKey, dayOf(it.reportDate));   // 수거월만 이동 — 보고일자는 그대로
    it.auto = false;                                  // 직접 옮겼으니 자동 이월 표시는 끝난다
    it.manual = true;                                 // 실서버: 이 기기에만 저장할 수동 이동
    syncRoll(it.owner);                               // 한도와 상관없이 그 달로 그냥 옮긴다
    var now = byId(id);
    var pair = movePairText(fromKey, keyOf(now.date));
    pushLog({ kind: 'move', html: '<b>' + esc(now.client) + '</b> ' + man(now.amount) + '만 · 수거 ' + monthNo(fromKey) + '월 → ' + monthNo(toKey) + '월 이동 · 보고 ' + reportShort(now) + ' 그대로 · ' + pair });
    pulseId = now.id;
    persist();
    render();
    setMovePair(fromKey, toKey);
    toastAction(now.client + ' ' + man(now.amount) + '만 · 수거 ' + monthNo(toKey) + '월로 이동', '보고 ' + reportShort(now) + ' 그대로 · ' + briefPair(fromKey, toKey));
    setTimeout(function () { pulseId = null; }, 1400);
  }

  /* ---------- 월간현황 연동 ---------- */
  // 이월관리의 최종 배정을 실제 보고처럼 월간현황(2026년 1·2·3월)에 넣는다.
  function monthlyRows() {
    var stamp = Date.UTC(2026, 0, 1, 9, 0, 0);
    return state.items.map(function (it) {
      var mk = keyOf(it.date);                        // 수거월 — 집계 기준
      var rd = reportDateOf(it);                      // 보고일자 — 고정
      return {
        id: 'plus-ro-' + it.id, createdAt: stamp + it.seq * 60000, updatedAt: stamp + it.seq * 60000,
        date: rd, owner: it.owner, client: it.client, clientCode: '', branchName: '',
        type: it.type, product: it.product, amount: num(it.amount),
        collectionYear: Number(mk.slice(0, 4)), collectionMonth: Number(mk.slice(5, 7)),
        prescriptionDone: false, successCase: ''
      };
    });
  }
  function syncMonthly() {
    if (LIVE) return;   // 실서버: 실제 보고가 그대로 월간현황이다 — 미리보기 행을 끼우지 않는다
    var shim = window.PLUS_SHIM;
    if (!shim || typeof shim.applyRollover !== 'function') return;
    shim.applyRollover(monthlyRows());
    monthlyDirty = true;
  }

  /* ===================================================================
     ‘이대로 설정’ — 확정된 이월 배치를 월간현황에 반영한다
     -------------------------------------------------------------------
     · 카드의 ←·→ 는 초안(미리보기)에만 쌓이고 월간현황은 그대로다.
     · 이 버튼을 눌렀을 때만 확정(mrplus.rollover.v1.live.applied)이 바뀌고,
       app.js 의 월간현황이 그 확정 맵(reportId → 수거월)을 읽어 다시 그린다.
     · /api/reports 로 나가는 쓰기는 없다 — 실제 보고·12월 이하 실적은 그대로다.
     =================================================================== */
  function refreshDashboard() {
    // 월간현황(app.js)이 확정 맵을 다시 읽고 금액·건수를 새로 계산한다
    try { window.dispatchEvent(new CustomEvent('mrro:applied')); } catch (e) {}
    try {
      if (typeof window.render === 'function') window.render();
      else if (typeof window.loadData === 'function') window.loadData();
    } catch (e) {}
  }

  function applyDraft() {
    if (!LIVE) { toast('연습 모드에서는 바로 반영됩니다'); return; }
    var draft = cleanMap(liveOverrides());
    var current = liveApplied();
    var n = pendingCount();
    if (!n) { toast('월간현황에 이미 반영되어 있습니다'); return; }
    undoState = null;
    undoApplied = { map: current.map, at: current.at };   // 되돌리기용 직전 확정 상태
    saveLiveApplied(draft, Date.now());
    var items = ownerItems();
    var amount = 0, count = 0;
    Object.keys(draft).forEach(function (id) {
      var hit = null;
      for (var i = 0; i < items.length; i++) if (String(items[i].id) === String(id)) { hit = items[i]; break; }
      if (!hit) return;
      count += 1;
      amount += num(hit.amount);
    });
    pushLog({
      kind: 'apply',
      html: '<b>이대로 적용</b> ' + n + '건을 월간현황에 반영 · ' + esc(currentOwner()) +
        (count ? ' · 수거월 옮긴 보고 ' + count + '건 ' + man(amount) + '만' : '') +
        ' · 실제 보고(DB)는 그대로'
    });
    try {
      store.set(META_KEY, JSON.stringify({
        v: DATA_V, live: 1, owner: currentOwner(), seq: state.seq, ids: [],
        log: state.log.slice(0, 10), activeMonth: state.activeMonth || currentKey()
      }));
    } catch (e) {}
    refreshDashboard();
    render();
    toastAction('월간현황에 반영했습니다 · ' + n + '건', '실제 보고(DB)는 그대로 · 되돌리기로 반영 전 상태로');
  }
  function flushMonthly() {
    if (LIVE) return;
    if (!monthlyDirty) return;
    monthlyDirty = false;
    try {
      if (typeof window.render === 'function') window.render();
      else if (typeof window.loadData === 'function') window.loadData();
    } catch (e) {}
  }

  /* ---------- 시트 ---------- */
  /* 수정·삭제는 원본 사이트의 보고 수정 화면·삭제 확인 창이 맡으므로,
     여기 남는 시트는 ‘초기 상태로 되돌리기’ 하나뿐이다. */
  function ensureSheets() {
    if (document.getElementById('mrroSheetReset')) return;
    var html = '' +
      '<div class="mrro-sheet" id="mrroSheetReset" hidden>' +
      '<div class="backdrop" data-mrro-action="backdrop"></div>' +
      '<div class="mrro-sheet-card">' +
      '<div class="mrro-grip"></div>' +
      '<header class="mrro-sheet-head"><div><h2>초기 상태로 되돌리기</h2><span class="sub">연습으로 넣은 기록이 모두 사라집니다</span></div>' +
      '<button class="mrro-x" type="button" data-mrro-action="close" aria-label="닫기">✕</button></header>' +
      (LIVE
        ? '<p style="margin:0 0 4px;font-size:12.5px;line-height:1.6;color:#57534E">이 기기에 저장한 <b>수거월 조정</b>을 지우고 저장된 수거월로 되돌립니다. 실제 보고는 지우지 않습니다.</p>'
        : '<p style="margin:0 0 4px;font-size:12.5px;line-height:1.6;color:#57534E">담당자 7명의 <b>2025년 12월~2026년 2월 예시 보고 ' + sampleTotalCount() + '건</b>으로 되돌립니다. 지금까지 바꾼 연습 기록은 지워집니다.</p>') +
      '<footer class="mrro-sheet-foot"><button class="btn" type="button" data-mrro-action="close">취소</button>' +
      '<button class="btn primary" type="button" data-mrro-action="reset-confirm">초기화</button></footer>' +
      '</div></div>' +
      /* 하단 주황 적용 바 — 미반영 변경이 있을 때만 뜬다 (body 바로 아래 고정) */
      '<div class="mrro-applybar" id="mrroApplyBar" role="status" aria-live="polite" aria-label="미반영 조정 적용 바"></div>' +
            '<div class="mrro-toast" id="mrroToast" role="status" aria-live="polite"></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    wireToastDrag();
  }

  function openSheet(id) {
    closeSheets();
    var el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.classList.add('sheet-open');
  }
  function closeSheet(el) {
    if (!el) return;
    el.hidden = true;
    if (!$$('.mrro-sheet').some(function (s) { return !s.hidden; })) document.body.classList.remove('sheet-open');
  }
  function closeSheets() {
    $$('.mrro-sheet').forEach(function (s) { s.hidden = true; });
    document.body.classList.remove('sheet-open');
  }

  /* ===================================================================
     기존 보고 수정·삭제 화면 연결
     -------------------------------------------------------------------
     이월관리 카드의 보고는 월간현황에도 같은 보고로 들어가 있다(plus-ro-<id>).
     그래서 수정·삭제는 그 보고를 원본 사이트 함수에 넘겨 **일일현황·월간현황에서
     쓰는 그 보고 수정 화면(#reportForm)과 삭제 확인 창(#crmDeleteDialog)**이
     그대로 열리게 하고, 저장·삭제된 결과만 이월관리 카드로 되돌려 받는다.
     =================================================================== */
  var REPORT_PREFIX = 'plus-ro-';
  var bridgeDayRef = null;      // 연습 기록의 휴일·주말 보고일을 잠시 근무일로 두는 보정

  function bridgeReportId(it) { return LIVE ? String(it.id) : REPORT_PREFIX + it.id; }
  function isBridgeId(id) { return LIVE ? true : String(id == null ? '' : id).indexOf(REPORT_PREFIX) === 0; }
  function bridgeItemId(id) { return LIVE ? String(id == null ? '' : id) : String(id == null ? '' : id).slice(REPORT_PREFIX.length); }
  function reportList() { return Array.isArray(window.reports) ? window.reports : null; }
  function findReport(id) {
    var list = reportList();
    if (!list) return null;
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
    return null;
  }
  function bridgeStamp(it) { return Date.UTC(2026, 0, 1, 9, 0, 0) + num(it.seq) * 60000; }
  function reportOf(it) {
    var mk = keyOf(it.date);
    return {
      id: bridgeReportId(it), createdAt: bridgeStamp(it), updatedAt: bridgeStamp(it),
      date: reportDateOf(it), owner: it.owner, client: it.client,
      clientCode: '', branchName: String(it.branch || ''),
      type: it.type, product: it.product, amount: num(it.amount),
      collectionYear: Number(mk.slice(0, 4)), collectionMonth: Number(mk.slice(5, 7)),
      prescriptionDone: false, successCase: ''
    };
  }
  /* 원본 화면이 고칠 보고를 window.reports(와 오프라인 shim 쪽)에 세워 둔다.
     월간현황 행은 지점을 비워 두므로, 수정 화면에서 지점이 지워지지 않게 여기서만 채운다. */
  function prepareReport(it) {
    if (LIVE) return findReport(String(it.id));   // 실서버 보고는 window.reports에 그대로 있다
    syncMonthly();
    var row = findReport(bridgeReportId(it));
    if (!row) {
      row = reportOf(it);
      var list = reportList();
      if (list) list.unshift(row);
    }
    row.branchName = String(it.branch || '');
    return row;
  }
  /* 연습 기록은 주말·휴일 보고일도 있다. 이미 있는 그 보고를 고치는 동안만
     그 날짜를 근무일로 두어, 원본 화면의 ‘휴일에는 입력 불가’에 막히지 않게 한다. */
  function allowReportDay(date) {
    denyReportDay();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return;
    var days = window.teamCalendarDays;
    if (!Array.isArray(days) || typeof window.isNonWorkingDateText !== 'function') return;
    if (!window.isNonWorkingDateText(date)) return;
    var row = { id: 'plus-ro-day-' + date, date: date, status: 'workday', label: '이월관리 수정', createdAt: Date.now(), updatedAt: Date.now() };
    days.push(row);
    bridgeDayRef = { list: days, row: row };
  }
  function denyReportDay() {
    if (!bridgeDayRef) return;
    var i = bridgeDayRef.list.indexOf(bridgeDayRef.row);
    if (i >= 0) bridgeDayRef.list.splice(i, 1);
    bridgeDayRef = null;
  }

  /* 이 페이지에 원본 사이트(보고 수정 화면·삭제 확인 창)가 없으면 — 이월관리 단독 미리보기 —
     임의의 수정창을 대신 띄우지 않고, 어디서 고치는지만 알려 준다. */
  function bridgeMissing() {
    toast('수정·삭제는 MR 일일보고의 이월관리에서 기존 보고 화면으로 열립니다');
  }

  function openReportEdit(id) {
    var it = byId(id);
    if (!it) return;
    if (typeof window.startEdit !== 'function' || !reportList()) { bridgeMissing(); return; }
    var row = prepareReport(it);
    allowReportDay(reportDateOf(it));
    window.startEdit(row);          // ← 일일현황·월간현황의 그 ‘보고 수정’ 화면
  }

  function openReportDelete(id) {
    var it = byId(id);
    if (!it) return;
    if (typeof window.deleteData !== 'function' || !reportList()) { bridgeMissing(); return; }
    prepareReport(it);
    window.deleteData(bridgeReportId(it));   // ← 그 삭제 확인 창(체크 후 삭제)
  }

  /* 원본 화면에서 저장된 보고를 이월관리 카드로 되돌려 받는다 */
  function applyEditedReport(id) {
    if (LIVE) {
      var ov = liveOverrides();
      if (Object.prototype.hasOwnProperty.call(ov, String(id))) { delete ov[String(id)]; saveLiveOverrides(ov); }
      refreshLive();
      return;
    }
    var it = byId(bridgeItemId(id));
    var saved = findReport(id);
    if (!it || !saved) return;
    var rd = String(saved.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rd)) rd = reportDateOf(it);
    var prevCol = keyOf(it.date);
    var prevReport = reportDateOf(it);
    var prevOwner = it.owner;
    var baseKey = shiftMonth(keyOf(rd), 1);          // 기본 수거월 = 보고 다음 달
    var cy = num(saved.collectionYear), cm = num(saved.collectionMonth);
    var mk = (cy >= 2000 && cm >= 1 && cm <= 12) ? cy + '-' + pad2(cm) : baseKey;
    /* 카드가 ‘자동 이월’로 들어와 있고 사용자가 수거월을 건드리지 않은 채 보고일만 고쳤다면,
       바뀐 보고 다음 달 기준으로 자동 배정을 다시 계산한다. 그 밖에는 고른 수거월 그대로(밀지 않는다). */
    var reportChanged = rd !== prevReport;
    var keepAuto = !!it.auto && (mk === shiftMonth(keyOf(prevReport), 1) || reportChanged);
    captureUndo();
    it.reportDate = rd;
    it.entered = rd;
    /* 위쪽 담당자(이름) 선택기로 담당자를 바꿔 저장했으면 카드도 그 사람 것으로 옮긴다 */
    var newOwner = String(saved.owner || '').trim();
    if (newOwner && newOwner !== prevOwner) it.owner = newOwner;
    it.amount = num(saved.amount) || it.amount;
    it.type = saved.type || it.type;
    var prevProduct = it.product;
    it.product = saved.product || it.product;
    /* 품목을 바꿈 저장했으면 상세줄 앞의 옛 품목 설명도 새 품목으로 맞춘다(카드 안에서 말이 엇갈리지 않게) */
    if (String(it.product || '') !== String(prevProduct || '')) it.detail = detailForProduct(it.detail, it.product);
    it.client = String(saved.client || '').trim() || it.client;
    it.branch = String(saved.branchName || '').trim();
    if (keepAuto) {
      mk = autoColKey(it.owner, rd, it.amount, it.id);
      it.auto = mk !== baseKey;
    } else {
      it.auto = false;
    }
    it.date = makeDate(mk, dayOf(rd));               // 고른 수거월 그대로(기본값 = 보고 다음 달)
    syncRoll(prevOwner);
    if (it.owner !== prevOwner) syncRoll(it.owner);
    var now = byId(it.id) || it;
    pushLog({
      kind: keyOf(now.date) === baseKey ? 'edit' : 'keep',
      html: '<b>' + esc(now.client) + '</b> ' + man(now.amount) + '만 원 수정 · 보고 ' + reportShort(now) +
        (prevReport !== reportDateOf(now) ? ' (보고일 ' + dateShort(prevReport) + ' → ' + reportShort(now) + ')' : '') +
        (now.owner !== prevOwner ? ' · 담당 ' + esc(prevOwner) + '→' + esc(now.owner) : '') +
        ' · ' + placeWord(now)
    });
    pulseId = now.id;
    persist();
    render();
    syncMonthly();
    setTimeout(function () { pulseId = null; }, 1400);
  }

  /* 원본 삭제 확인 창에서 지워진 보고를 이월관리에서도 뺀다 */
  function applyDeletedReport(id) {
    if (LIVE) {
      var ov = liveOverrides();
      if (Object.prototype.hasOwnProperty.call(ov, String(id))) { delete ov[String(id)]; saveLiveOverrides(ov); }
      refreshLive();
      return;
    }
    var it = byId(bridgeItemId(id));
    if (!it) return;
    captureUndo();
    var label = man(it.amount) + '만 원';
    var where = '수거 ' + monthNo(keyOf(it.date)) + '월 (보고 ' + reportShort(it) + ')';
    var owner = it.owner;
    state.items = state.items.filter(function (x) { return x.id !== it.id; });
    syncRoll(owner);
    pushLog({ kind: 'del', html: '<b>' + esc(it.client) + '</b> ' + label + ' 삭제 · ' + where + '에서 빠짐' });
    persist();
    render();
    syncMonthly();
    toastAction(it.client + ' ' + label + ' 삭제', where + '에서 빠짐 · 되돌리기로 바로 복구');
  }

  /* 원본 사이트의 저장·삭제가 끝난 뒤에 이월관리로 되돌려 받는다 */
  function installBridge() {
    if (installBridge.done) return;
    installBridge.done = true;
    var update = window.updateData;
    if (typeof update === 'function') {
      window.updateData = function (item) {
        var id = item && item.id;
        var done = update.apply(this, arguments);
        if (!isBridgeId(id) || !done || typeof done.then !== 'function') return done;
        return done.then(function (result) {
          try { applyEditedReport(id); } catch (e) {}
          return result;
        });
      };
    }
    /* 이월관리 카드에는 ‘이미 등록된 거래처’ 확인을 묻지 않는다.
       같은 거래처·구분의 다른 보고가 있으면 원본 화면이 confirm()을 띄우는데,
       미니앱에서는 confirm()이 늘 ‘아니오’라 확인 창을 만들면 저장이 그대로 막힌다. */
    var duplicate = window.findDuplicateReport;
    if (typeof duplicate === 'function') {
      window.findDuplicateReport = function (item) {
        if (item && isBridgeId(item.id)) return null;
        return duplicate.apply(this, arguments);
      };
    }
    var call = window.api;
    if (typeof call === 'function') {
      window.api = function (method, body, query) {
        var result = call.apply(this, arguments);
        if (String(method || 'GET').toUpperCase() !== 'DELETE') return result;
        var id = (body && body.id) || (/[?&]id=([^&]*)/.exec(String(query || '')) || [])[1];
        try { id = id ? decodeURIComponent(id) : id; } catch (e) {}
        if (!isBridgeId(id) || !result || typeof result.then !== 'function') return result;
        result.then(function () { setTimeout(function () { applyDeletedReport(id); }, 0); });
        return result;
      };
    }
    // 수정 화면을 닫으면(저장·취소) 임시 근무일 보정을 되돌린다
    new MutationObserver(function () {
      if (!document.body.classList.contains('crm-is-editing')) denyReportDay();
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  /* ===================================================================
     초기화 — 이번에 옮긴 초안만 취소한다 (2026-12-17 확정)
     -------------------------------------------------------------------
     · 예전에는 초기화가 확정 맵(LIVE_APPLIED_KEY)까지 지워서 이미 적용해 둔
       값까지 날렸다. 이제는 그러지 않는다.
     · 초안(draft)만 직전 확정(applied) 상태로 되돌리므로 pending = 0 이 되고,
       하단 주황 바가 사라지며 월간현황도 직전 적용 상태 그대로 남는다.
     =================================================================== */
  function resetDraft() {
    if (!LIVE) { openSheet('mrroSheetReset'); return; }
    var n = pendingCount();
    if (!n) { toast('되돌릴 변경이 없습니다'); paintApplyBar(); return; }
    var applied = cleanMap(liveApplied().map);
    saveLiveOverrides(applied);        // 초안만 확정 상태로 — LIVE_APPLIED_KEY 는 그대로
    refreshLive();                     // 카드를 확정 상태로 다시 읽는다(보고 있는 월 유지)
    pushLog({
      kind: 'reset',
      html: '<b>초기화</b> — 이번에 옮긴 <b>' + n + '건</b>만 취소 · 직전 <b>이대로 적용</b> 상태 그대로'
    });
    persist();
    render();
    toast('이번에 옮긴 ' + n + '건만 취소 · 월간현황은 직전 적용 상태 그대로');
  }

  function resetAll() {
    if (LIVE) {
      // 예전 동작(확정 맵까지 삭제)은 되살리지 않는다 — 초안만 되돌린다
      closeSheets();
      resetDraft();
      return;
    }
    store.clearAll();
    seed();
    pulseId = null;
    render();
    closeSheets();
    toast('초기 상태로 되돌렸습니다 · 7명 2025년 12월~2026년 2월 예시 ' + state.items.length + '건');
  }

  function hideToast() {
    var el = $('#mrroToast');
    if (!el) return;
    el.classList.remove('show', 'dragging', 'leaving');
    el.style.transform = '';
    el.style.opacity = '';
    el.innerHTML = '';
  }

  /* 하단 되돌리기 토스트 — 손으로 잡아 아래로 내리면 닫힌다(swipe-to-dismiss).
     되돌리기 버튼은 드래그 시작에서 빠지므로 탭으로누르는 동작은 그대로다. */
  var toastDrag = { on: false, startY: 0, dy: 0, id: null };
  function toastBeginDrag(y, target) {
    var el = $('#mrroToast');
    if (!el || !el.classList.contains('show')) return false;
    if (target && target.closest && target.closest('.mrro-undo')) return false;   // 되돌리기 버튼은 그대로 누른다
    toastDrag.on = true; toastDrag.startY = y; toastDrag.dy = 0;
    el.classList.add('dragging');
    clearTimeout(toastTimer);
    return true;
  }
  function toastMoveDrag(y) {
    var el = $('#mrroToast');
    if (!el || !toastDrag.on) return;
    toastDrag.dy = Math.max(0, y - toastDrag.startY);
    el.style.transform = 'translate(-50%, ' + toastDrag.dy.toFixed(1) + 'px)';
    el.style.opacity = String(Math.max(0.3, 1 - toastDrag.dy / 150).toFixed(2));
  }
  function toastEndDrag() {
    var el = $('#mrroToast');
    if (!el || !toastDrag.on) return;
    var dy = toastDrag.dy;
    toastDrag.on = false; toastDrag.dy = 0; toastDrag.id = null;
    el.classList.remove('dragging');
    if (dy >= 28) { toastDismissDown(dy); return; }   // 28px 넘게 내려 놓으면 닫힌다
    el.style.transform = '';
    el.style.opacity = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 3000);         // 안 닫켰으면 원래대로 잠시 뒤 자동 종료
  }
  function toastDismissDown(dy) {
    var el = $('#mrroToast');
    if (!el) return;
    clearTimeout(toastTimer);
    el.classList.remove('dragging');
    el.classList.add('leaving');
    el.style.transform = 'translate(-50%, ' + Math.max(160, dy + 120) + 'px)';
    el.style.opacity = '0';
    setTimeout(function () {
      el.classList.remove('show', 'leaving');
      el.style.transform = '';
      el.style.opacity = '';
      el.innerHTML = '';
    }, 230);
  }
  function wireToastDrag() {
    var el = $('#mrroToast');
    if (!el || el.getAttribute('data-drag-wired')) return;
    el.setAttribute('data-drag-wired', '1');
    if (window.PointerEvent) {
      el.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!toastBeginDrag(e.clientY, e.target)) return;
        toastDrag.id = e.pointerId;
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
      });
      el.addEventListener('pointermove', function (e) {
        if (!toastDrag.on || (toastDrag.id !== null && e.pointerId !== toastDrag.id)) return;
        if (e.cancelable) e.preventDefault();   // 글자 선택·화면 스크롤이 끼어들지 않게
        toastMoveDrag(e.clientY);
      });
      el.addEventListener('pointerup', function (e) {
        if (toastDrag.id !== null && e.pointerId !== toastDrag.id) return;
        toastEndDrag();
      });
      el.addEventListener('pointercancel', function () { toastEndDrag(); });
      return;
    }
    el.addEventListener('touchstart', function (e) {
      var t = e.touches && e.touches[0];
      if (t) toastBeginDrag(t.clientY, e.target);
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      var t = e.touches && e.touches[0];
      if (!t || !toastDrag.on) return;
      if (e.cancelable) e.preventDefault();
      toastMoveDrag(t.clientY);
    }, { passive: false });
    el.addEventListener('touchend', toastEndDrag);
    el.addEventListener('touchcancel', toastEndDrag);
  }

  function toast(text) {
    var el = $('#mrroToast');
    if (!el) return;
    el.className = 'mrro-toast show';
    el.style.transform = '';
    el.style.opacity = '';
    el.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 2800);
  }

  // 무엇을 얼마나 어느 달로 옮겼는지 + 바로 되돌리기
  function toastAction(main, sub) {
    var el = $('#mrroToast');
    if (!el) return;
    el.className = 'mrro-toast show has-undo';
    el.style.transform = '';
    el.style.opacity = '';
    el.innerHTML = '<span class="tx">' + esc(main) + (sub ? '<em>' + esc(sub) + '</em>' : '') + '</span>' +
      '<button type="button" class="mrro-undo" data-mrro-action="undo">되돌리기</button>';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 7000);
  }

  /* ---------- 되돌리기(Undo) ---------- */
  function snapshotState() {
    return JSON.parse(JSON.stringify({
      items: state.items, seq: state.seq,
      log: state.log, activeMonth: state.activeMonth
    }));
  }
  function captureUndo() { undoState = snapshotState(); }
  function briefPair(fromKey, toKey) {
    var items = ownerItems(), limit = limitFor(currentOwner());
    function t(k) { return monthName(k) + ' 수거 ' + man(monthStat(k, items, limit).total) + '만'; }
    return t(fromKey) + ' · ' + t(toKey);
  }
  function doUndo() {
    /* ‘이대로 설정’ 되돌리기 — 확정 맵만 직전 값으로 되돌리고 월간현황을 다시 그린다 */
    if (undoApplied) {
      var prev = undoApplied;
      undoApplied = null;
      saveLiveApplied(prev.map, prev.at);
      refreshDashboard();
      render();
      hideToast();
      toast('반영 전으로 되돌렸어요');
      return;
    }
    if (!undoState) { toast('되돌릴 동작이 없어요'); return; }
    var snap = undoState;
    undoState = null;
    state.items = snap.items;
    state.seq = snap.seq;
    state.log = snap.log;
    state.activeMonth = snap.activeMonth;
    knownIds = {};
    state.items.forEach(function (i) { knownIds[i.id] = true; });
    syncRoll(currentOwner());      // 되돌릴 때는 그때의 배치를 그대로 지킨다
    persist();
    render();
    hideToast();
    toast('되돌렸어요');
  }

  /* ---------- 이벤트 ---------- */
  function onClick(e) {
    var sum = e.target.closest ? e.target.closest('.m-taillist, .m-tailwrap > summary') : null;
    if (sum) {
      var wrap = e.target.closest('.m-tailwrap');
      if (wrap) {
        var wk = wrap.getAttribute('data-mrro-tail');
        // 다음 렌더에서도 열린 상태를 유지한다
        setTimeout(function () {
          if (wrap.open) tailOpen[wk] = true; else delete tailOpen[wk];
        }, 0);
      }
    }
    var el = e.target.closest ? e.target.closest('[data-mrro-action]') : null;
    if (!el) return;
    var action = el.getAttribute('data-mrro-action');
    switch (action) {
      case 'month': activateMonth(el.getAttribute('data-month')); break;
      case 'edit': openReportEdit(el.getAttribute('data-id')); break;
      case 'delete': openReportDelete(el.getAttribute('data-id')); break;
      case 'close': closeSheet(el.closest('.mrro-sheet')); break;
      case 'backdrop': closeSheet(el.closest('.mrro-sheet')); break;
      case 'reset': openSheet('mrroSheetReset'); break;
      case 'reset-draft': resetDraft(); break;
      case 'reset-confirm': resetAll(); break;
      case 'apply': applyDraft(); break;
      case 'seed-example': seedExample(); break;
      case 'move': moveItem(el.getAttribute('data-id'), Number(el.getAttribute('data-dir'))); break;
      case 'tail-more': {
        var tk = el.getAttribute('data-month');
        tailOpen[tk] = true;
        renderDetail(currentOwner(), ownerItems(), limitFor(currentOwner()));
        var tw = $('#mrroHero .m-tailwrap');
        if (tw) { tw.open = true; try { tw.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
        break;
      }
      case 'undo': doUndo(); break;
      case 'rail-prev': scrollRail(-1); break;
      case 'rail-next': scrollRail(1); break;
      case 'mini-top': window.scrollTo({ top: 0, behavior: 'smooth' }); break;
      default: break;
    }
    if (action !== 'mini-top' && (el.tagName === 'LI' || el.tagName === 'BUTTON' || el.tagName === 'A')) e.preventDefault();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      if ($$('.mrro-sheet').some(function (s) { return !s.hidden; })) { closeSheets(); return; }
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList && e.target.classList.contains('m-entry')) {
      e.preventDefault();
      openReportEdit(e.target.getAttribute('data-id'));
    }
  }

  /* ---------- 부팅 ---------- */
  function boot() {
    booted = true;
    var host = document.getElementById('plusRollover');
    if (!host) return;
    if (window.viewNames && window.viewNames.indexOf('rollover') < 0) window.viewNames.push('rollover');
    if (!load()) seed();
    host.innerHTML = shellHtml();
    installBridge();
    ensureSheets();
    wireToastDrag();
    ensureMiniBar();
    render();

    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    var maccHost = $('#mrroMacc');
    if (maccHost) maccHost.addEventListener('keydown', onTabKey);

    // 헤더의 담당자 선택이 바뀌면 이 화면도 같은 사람으로 다시 그린다
    var sel = document.getElementById('owner');
    if (sel) {
      sel.addEventListener('change', function () {
        if (!activeRollover()) return;
        state.activeMonth = state.activeMonth || BASE_KEY;
        render();
      });
    }
    // 화면 전환: 이월관리로 들어올 때 그리고 나갈 때
    new MutationObserver(function () {
      var on = activeRollover();
      if (on === wasRollover) return;
      wasRollover = on;
      if (on) {
        render();
        initMiniBar();
        setTimeout(function () { syncBar(); updateRailNav(); centerActiveTab(); }, 100);
      } else {
        setMiniBar(false);
        clearMovePair();
        document.body.classList.remove('mrro-bar-on');   // 다른 화면에서는 하단 바 자리를 비우지 않는다
        setTimeout(flushMonthly, 30);   // 월간현황으로 나가면 이월 배정을 바로 반영
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    // 페이지를 열자마자 월간현황(2026년 1·2·3월)에도 배정이 보이도록 한 번 맞춰 둔다
    setTimeout(function () {
      syncMonthly();
      if (document.body.classList.contains('view-dashboard')) flushMonthly();
      else monthlyDirty = true;
    }, 900);

    window.addEventListener('scroll', function () { if (activeRollover()) syncBar(); }, { passive: true });
    window.addEventListener('resize', function () { if (activeRollover()) { updateRailNav(); syncBar(); } }, { passive: true });
    window.addEventListener('orientationchange', function () { setTimeout(updateRailNav, 260); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 0); });
  else setTimeout(boot, 0);
})();
