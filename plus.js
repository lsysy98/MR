/* ================= MR 일일보고 PLUS — 영업분석 · 지점·본부현황 · 일정 ================= */
(function () {
  'use strict';
  var D = window.PLUS_DATA || {};
  var OWNERS = ['성진욱', '김무영', '김태홍', '이승엽', '제성규', '송진영', '이현욱'];
  var LIVE = !!window.PLUS_LIVE;
  var OWNER_BRANCH = D.ownerBranches || {};
  var HQ_OF = window.branchHeadquarters || {};

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseDate(s) {
    var p = String(s || '').split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  function addDays(s, n) {
    var d = parseDate(s); d.setDate(d.getDate() + n); return ymd(d);
  }
  function dayDiff(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
  function won(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR') + '원'; }
  function man(n) {
    var v = Number(n) || 0;
    if (Math.abs(v) >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, '') + '억원';
    if (Math.abs(v) >= 10000) return Math.round(v / 10000).toLocaleString('ko-KR') + '만원';
    return v.toLocaleString('ko-KR') + '원';
  }
  function pct(n, d) { return d ? Math.round(n / d * 100) : 0; }
  function signedPct(v) { var p = Math.round((v - 1) * 100); return (p > 0 ? '+' : '') + p + '%'; }
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  function dateLabel(s) {
    var d = parseDate(s);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + DOW[d.getDay()] + ')';
  }
  function shortDate(s) { var d = parseDate(s); return (d.getMonth() + 1) + '/' + d.getDate(); }
  function mdw(s) { var d = parseDate(s); return (d.getMonth() + 1) + '/' + d.getDate() + '(' + DOW[d.getDay()] + ')'; }
  function monthLabel(ym) { return ym.slice(0, 4) + '년 ' + Number(ym.slice(5, 7)) + '월'; }
  function sumBy(list, fn) { return list.reduce(function (s, x) { return s + (Number(fn(x)) || 0); }, 0); }

  /* ---------- 데이터 원천 ----------
     미니앱: window.PLUS_DATA.reports (내장 스냅샷)
     실서버: window.PLUS_LIVE_REPORTS() — 원본 앱이 /api/reports로 받아 둔 window.reports
     화면은 이 배열만 보고 계산하고, 보고가 바뀌면 reloadData()로 다시 계산한다. */
  var REPORTS = [];
  var TODAY = ymd(new Date());
  var REF = TODAY;
  var MONTH = '';
  var FROM90 = '';
  var PREV_MONTH = '';
  var REF_DAY = 1;
  var NEXT_MONTH = '';

  function sourceRows() {
    if (LIVE && typeof window.PLUS_LIVE_REPORTS === 'function') return window.PLUS_LIVE_REPORTS() || [];
    return D.reports || [];
  }
  function applySource() {
    TODAY = ymd(new Date());
    REPORTS = (sourceRows() || []).map(function (a) {
      return {
        id: a[0], date: a[3], owner: a[4], client: a[5], clientCode: a[6], branch: a[7],
        type: a[8], product: a[9], amount: Number(a[10]) || 0,
        collYear: Number(a[11]) || 0, collMonth: Number(a[12]) || 0,
        coll: a[11] && a[12] ? String(a[11]) + '-' + pad(Number(a[12])) : ''
      };
    }).filter(function (r) { return r.date && r.amount >= 0; });
    /* 기준일 — 실서버는 오늘, 미니앱은 마지막 보고일 */
    REF = LIVE ? TODAY : REPORTS.reduce(function (m, r) { return r.date > m ? r.date : m; }, '2000-01-01');
    MONTH = REF.slice(0, 7);
    FROM90 = addDays(REF, -89);
    var pd = parseDate(MONTH + '-01'); pd.setMonth(pd.getMonth() - 1);
    PREV_MONTH = ymd(pd).slice(0, 7);
    REF_DAY = Number(REF.slice(8, 10));
    var nd = parseDate(MONTH + '-01'); nd.setMonth(nd.getMonth() + 1);
    NEXT_MONTH = ymd(nd).slice(0, 7);
    if (LIVE && window.analyticsOwnerBranches) OWNER_BRANCH = window.analyticsOwnerBranches;
  }
  applySource();

  /* ================= 1. 실적·분석 — 선택 담당자 1명 · 본인 본부 지점만 ================= */
  var PG = [
    { name: '세파·아목', cls: 'm1' }, { name: '록소', cls: 'm2' }, { name: '모사', cls: 'm3' },
    { name: '클로르', cls: 'm4' }, { name: '기타', cls: 'm5' }
  ];

  var STATUS = {
    ok: { tag: 'done', text: '활발' },
    slow: { tag: 'amber', text: '주춤' },
    gap: { tag: 'red', text: '공백' },
    none: { tag: 'gray', text: '기록 없음' }
  };

  /* ---- 처방 세팅 분류: 3제 풀세팅 / 클로르 단독 / 그 외(2제·단품) ----
     3제 = 항생제(세파·아목시) + 소염진통(록소·나프록소·아세클로페낙) + 위장(모사·알마펜·에스오메프)가
     한 번에 들어간 처방. 클로르가 함께 붙어도 3제로 센다. 클로르만 있으면 클로르 단독. */
  var SETUP_PILLARS = [/세파|아목시/, /록소|나프록소|아세클로페낙/, /모사|알마펜|에스오메프/];
  var SETUP_KEYS = ['three', 'chlor', 'other'];
  var SETUP_LABEL = { three: '3제 세팅', chlor: '클로르 단독', other: '2제·단품' };
  function setupOf(r) {
    var p = r.product || '';
    var pillars = p.indexOf('3제') >= 0 ? 3 : SETUP_PILLARS.filter(function (re) { return re.test(p); }).length;
    if (pillars >= 3) return 'three';
    if (!pillars && /클로르/.test(p)) return 'chlor';
    return 'other';
  }
  function groupsOf(r) {
    var p = r.product || '', g = [0, 0, 0, 0, 0];
    if (p.indexOf('3제') >= 0) { g[0] = g[1] = g[2] = 1; }
    if (/세파|아목시/.test(p)) g[0] = 1;
    if (/록소|나프록소|아세클로페낙/.test(p)) g[1] = 1;
    if (/모사|알마펜|에스오메프/.test(p)) g[2] = 1;
    if (/클로르/.test(p)) g[3] = 1;
    if (!g[0] && !g[1] && !g[2] && !g[3]) g[4] = 1;
    return g;
  }
  function statOf(list) {
    var st = { n: list.length, amount: 0, newN: 0, growN: 0, newAmt: 0, newShare: 0,
      mixAmt: [0, 0, 0, 0, 0], mix: [0, 0, 0, 0, 0], top: [0, 1], clients: {},
      setup: { three: 0, chlor: 0, other: 0 }, setupAmt: { three: 0, chlor: 0, other: 0 },
      setupPct: { three: 0, chlor: 0, other: 0 }, setupAmtPct: { three: 0, chlor: 0, other: 0 } };
    list.forEach(function (r) {
      st.amount += r.amount;
      if (r.type === '신규') { st.newN++; st.newAmt += r.amount; } else { st.growN++; }
      var g = groupsOf(r), k = g.reduce(function (s, v) { return s + v; }, 0) || 1;
      g.forEach(function (v, i) { if (v) st.mixAmt[i] += r.amount / k; });
      var bg = setupOf(r);
      st.setup[bg]++; st.setupAmt[bg] += r.amount;
      if (r.client) st.clients[r.client] = 1;
    });
    st.mix = st.mixAmt.map(function (v) { return pct(v, st.amount); });
    st.newShare = pct(st.newAmt, st.amount);
    SETUP_KEYS.forEach(function (k2) {
      st.setupPct[k2] = pct(st.setup[k2], st.n);
      st.setupAmtPct[k2] = pct(st.setupAmt[k2], st.amount);
    });
    st.clientCount = Object.keys(st.clients).length;
    st.top = [0, 1, 2, 3, 4].sort(function (a, b) { return st.mixAmt[b] - st.mixAmt[a]; }).slice(0, 2);
    return st;
  }
  /* 담당자 1명의 배정 지점만 집계 (다른 본부·다른 담당자 접근 없음) */
  /* ---- 기간 기준: 최근 90일 / 이번 달 — 화면 전체가 이 기간으로 계산된다 ---- */
  var analysisPeriod = 'd90';
  function periodInfo() {
    if (analysisPeriod === 'month') {
      return {
        key: 'month',
        from: MONTH + '-01', to: REF,
        label: '이번 달 ' + shortDate(MONTH + '-01') + '~' + shortDate(REF),
        short: '이번 달',
        prevFrom: PREV_MONTH + '-01', prevTo: PREV_MONTH + '-' + pad(REF_DAY),
        prevLabel: '지난달 같은 기간'
      };
    }
    return {
      key: 'd90',
      from: FROM90, to: REF,
      label: '최근 90일 ' + shortDate(FROM90) + '~' + shortDate(REF),
      short: '최근 90일',
      prevFrom: addDays(FROM90, -90), prevTo: addDays(FROM90, -1),
      prevLabel: '직전 90일'
    };
  }
  function ownerStat(me, P) {
    return statOf(REPORTS.filter(function (r) {
      return r.owner === me && r.date >= P.from && r.date <= P.to;
    }));
  }

  /* 담당자 1명의 배정 지점만 집계 (다른 본부·다른 담당자 접근 없음) */
  function branchRows(owner, P) {
    var assigned = (OWNER_BRANCH[owner] || []).slice();
    var rows = assigned.map(function (b) {
      var all = REPORTS.filter(function (r) { return r.owner === owner && r.branch === b; });
      var cur = all.filter(function (r) { return r.date >= P.from && r.date <= P.to; });
      var d90 = all.filter(function (r) { return r.date >= FROM90 && r.date <= REF; });
      var last = all.reduce(function (mx, r) { return r.date > mx ? r.date : mx; }, '');
      var gap = last ? dayDiff(last, REF) : null;
      var status = !last ? 'none' : (gap >= 30 ? 'gap' : (gap >= 14 ? 'slow' : 'ok'));
      var clients = {};
      d90.forEach(function (r) { if (r.client) clients[r.client] = 1; });
      return {
        b: b, hq: HQ_OF[b] || '본부 미지정', n: all.length, last: last, gap: gap, status: status,
        amt: sumBy(cur, function (r) { return r.amount; }),
        nPer: cur.length,
        newN: cur.filter(function (r) { return r.type === '신규'; }).length,
        growN: cur.filter(function (r) { return r.type !== '신규'; }).length,
        n90: d90.length, amt90: sumBy(d90, function (r) { return r.amount; }),
        clients: Object.keys(clients).length
      };
    });
    var active = rows.filter(function (r) { return r.amt90 > 0; });
    var avg = active.length ? sumBy(active, function (r) { return r.amt90; }) / active.length : 0;
    rows.forEach(function (r) {
      r.low = r.amt90 > 0 && avg > 0 && r.amt90 < avg * 0.6;
      r.score = (r.status === 'none' ? 100 : 0) +
        (r.status === 'gap' ? 60 : r.status === 'slow' ? 30 : 0) +
        (r.low ? 25 : 0);
    });
    rows.sort(function (a, b) { return (b.score - a.score) || (b.amt - a.amt); });
    return { rows: rows, avg: avg };
  }
  function teamRef(me, P) {
    var list = REPORTS.filter(function (r) {
      return OWNERS.indexOf(r.owner) >= 0 && r.date >= P.from && r.date <= P.to;
    });
    var team = statOf(list);
    var per = OWNERS.map(function (o) {
      return { name: o, st: statOf(list.filter(function (r) { return r.owner === o; })) };
    }).sort(function (a, b) { return b.st.amount - a.st.amount; });
    var idx = 0;
    per.forEach(function (x, i) { if (x.name === me) idx = i; });
    return { team: team, per: per, rank: idx + 1, threePct: team.setupPct.three };
  }
  function mixHTML(st, compact, label) {
    var segs = st.mix.map(function (v, i) {
      if (!v && !compact) return '';
      return '<i class="' + PG[i].cls + '" style="width:' + (v || 0.6) + '%" title="' + PG[i].name + ' ' + v + '%"></i>';
    }).join('');
    var legend = st.mix.map(function (v, i) {
      if (!v) return '';
      return '<span><i class="' + PG[i].cls + '"></i>' + PG[i].name + ' <b>' + v + '%</b></span>';
    }).join('') || '<span>품목 기록 없음</span>';
    var head = label ? '<div class="plus-mix-head"><b>' + esc(label) + '</b><em>매출 기준</em></div>' : '';
    return '<div class="plus-mix">' + head + '<div class="plus-mix-bar">' + segs + '</div><div class="plus-mix-legend">' + legend + '</div></div>';
  }
  function deltaEm(cur, prev, label) {
    var name = label || '지난 기간';
    if (!prev) return '<em class="plus-flat">' + name + ' 기록 없음</em>';
    var d = Math.round((cur - prev) / prev * 100);
    return '<em class="' + (d > 0 ? 'plus-up' : (d < 0 ? 'plus-down' : 'plus-flat')) + '">' + name + ' 대비 ' + (d > 0 ? '+' : '') + d + '%</em>';
  }

  /* ---- 담당자는 헤더의 '담당자 선택' 하나로만 정한다 (화면 안에서 고르지 않음) ---- */
  var analysisOwner = '';
  function headerOwner() {
    var sel = document.getElementById('owner');
    var v = sel && sel.value ? String(sel.value).trim() : '';
    return OWNERS.indexOf(v) >= 0 ? v : '';
  }
  function needOwnerHTML() {
    return '<div class="plus-card plus-need">' +
      '<div class="plus-need-mark"><i data-icon="users" aria-hidden="true"></i></div>' +
      '<div class="plus-need-body"><h3>먼저 담당자를 골라 주세요</h3>' +
      '<p>오른쪽 위 <b>‘담당자 선택’</b>에서 이름을 고르면 그 담당자의 실적과 지점 현황만 표시됩니다.</p></div>' +
      '</div>';
  }
  function periodSegHTML(P) {
    return '<div class="plus-head plus-period-head">' +
      '<div class="plus-seg" id="plusPeriodSeg" role="group" aria-label="집계 기간">' +
        '<button type="button" data-pmode="d90"' + (P.key === 'd90' ? ' class="active"' : '') + '>최근 90일</button>' +
        '<button type="button" data-pmode="month"' + (P.key === 'month' ? ' class="active"' : '') + '>이번 달 ' + Number(MONTH.slice(5, 7)) + '월</button>' +
      '</div>' +
      '<span class="plus-period-note">' + esc(P.label) + ' 기준 · 매출과 신규 건수를 따로 집계</span>' +
    '</div>';
  }
  function rangeLine(me, st, br, P) {
    return '<div class="plus-range-line">' + esc(me) + ' 담당 · ' + P.label +
      ' · 실제 보고 ' + st.n + '건 · 담당 지점 ' + br.rows.length + '곳</div>';
  }
  function kpisHTML(st, stPrev, br, P) {
    var gaps = br.rows.filter(function (r) { return r.status === 'gap' || r.status === 'none'; });
    var slows = br.rows.filter(function (r) { return r.status === 'slow'; });
    var lows = br.rows.filter(function (r) { return r.status === 'ok' && r.low; });
    var attention = gaps.length + slows.length + lows.length;
    var bits = [];
    if (gaps.length) bits.push('공백 ' + gaps.length);
    if (slows.length) bits.push('주춤 ' + slows.length);
    if (lows.length) bits.push('저조 ' + lows.length);
    return '<div class="plus-kpis">' +
      '<div class="plus-kpi"><span>' + esc(P.short) + ' 매출</span><strong>' + man(st.amount) + '</strong>' +
        '<em>' + st.n + '건 · ' + st.clientCount + '곳 치과</em>' + deltaEm(st.amount, stPrev.amount, P.prevLabel) + '</div>' +
      '<div class="plus-kpi is-accent"><span>신규</span><strong>' + st.newN + '건</strong>' +
        '<em>' + man(st.newAmt) + ' · ' + st.newShare + '%</em></div>' +
      '<div class="plus-kpi"><span>증대</span><strong>' + st.growN + '건</strong>' +
        '<em>' + man(st.amount - st.newAmt) + ' · ' + (100 - st.newShare) + '%</em></div>' +
      '<div class="plus-kpi is-warn"><span>신경 쓸 지점</span><strong>' + attention + '곳</strong>' +
        '<em>' + (bits.length ? bits.join(' · ') : '지금은 없음') + '</em></div>' +
    '</div>';
  }

  /* ---- 요약 카드: 주력 품목 + 강점·약점·다음 액션 ---- */
  function coachOf(me, st, br, tr) {
    var gaps = br.rows.filter(function (r) { return r.status === 'gap' || r.status === 'none'; });
    var slows = br.rows.filter(function (r) { return r.status === 'slow'; });
    var lows = br.rows.filter(function (r) { return r.low; });
    var active30 = br.rows.filter(function (r) { return r.last && dayDiff(r.last, REF) < 30; }).length;
    var good = [], weak = [];
    /* 3제 세팅이 장점인지 먼저 판단한다 (건수 비중 팀 평균 이상 + 매출의 60% 이상이면 분명한 장점) */
    var s3 = st.setupPct.three, a3 = st.setupAmtPct.three;
    if (st.n >= 3 && s3 >= tr.threePct && a3 >= 60) {
      good.push('3제 세팅 ' + st.setup.three + '건 ' + s3 + '% (팀 평균 ' + tr.threePct + '%) · 매출의 ' + a3 + '%가 3제 — 풀세팅 장점');
    } else if (st.n >= 3 && s3 >= tr.threePct) {
      good.push('3제 세팅 ' + s3 + '% — 팀 평균(' + tr.threePct + '%)보다 높은 풀세팅 비중');
    }
    good.push((tr.rank === 1 ? '팀 매출 1위 ' : '팀 매출 ' + tr.rank + '위 ') + '(' + man(st.amount) + ')');
    if (active30 === br.rows.length) good.push('담당 ' + br.rows.length + '곳 모두 30일 안에 보고 — 커버리지 완벽');
    else if (active30 >= br.rows.length - 1) good.push(br.rows.length + '곳 중 ' + active30 + '곳 30일 안에 보고');
    if (gaps.length) {
      weak.push('30일+ 공백 ' + gaps.length + '곳 (' + gaps.slice(0, 2).map(function (x) { return x.b.replace('지점', ''); }).join('·') + ')');
    }
    if (slows.length) weak.push('14~29일 주춤 ' + slows.length + '곳 (' + slows.slice(0, 2).map(function (x) { return x.b.replace('지점', ''); }).join('·') + ')');
    if (lows.length) weak.push('90일 매출 저조 ' + lows.length + '곳 (' + lows.slice(0, 2).map(function (x) { return x.b.replace('지점', ''); }).join('·') + ')');
    if (!weak.length) weak.push('오래 비운 지점 없음 — 지점 관리 양호');
    var top = br.rows.filter(function (r) { return r.score > 0; })[0];
    var action = top
      ? top.b + ' ' + (top.status === 'none' ? '이번 주 첫 방문 — 배정 지점 보고 만들기' :
          top.status === 'gap' ? '이번 주 재방문 — ' + top.gap + '일 공백, 기존 처방처부터 점검' :
          top.status === 'slow' ? '2주 안에 방문 — ' + top.gap + '일째 보고 없음' :
          '방문해서 처방 품목 확대 상담 — 90일 ' + man(top.amt90) + '로 내 지점 평균의 ' + pct(top.amt90, br.avg) + '%')
      : (br.rows[0] ? br.rows[0].b + ' 처방처 1곳 3제 전환 시도 — 현재 페이스 유지' : '배정 지점 정보가 없습니다');
    /* 클로르 단독 비중이 팀 평균보다 높으면 탓하지 않고 세팅 제안으로만 이어 붙인다 */
    if (s3 < tr.threePct && st.setup.chlor >= 3) {
      action += ' · 클로르 단독 ' + st.setup.chlor + '건 처방처엔 3제 세팅 제안';
    }
    return { good: good.slice(0, 3), weak: weak.slice(0, 2), action: action };
  }
  /* ================= v7: 담당자 매출 순위 숫자 배지 ================= */
  function rankBadgeHTML(rank, periodName) {
    var pn = periodName || '최근 90일';
    return '<span class="plus-brief-rank' + (rank <= 3 ? ' is-top' : '') + '" title="팀 ' + pn + ' 매출 ' + rank + '위 · ' + OWNERS.length + '명 중"' +
      ' aria-label="팀 ' + pn + ' 매출 ' + rank + '위"><b>' + rank + '</b><i>위</i></span>';
  }
  /* 일일현황·월간현황 카드: 화면에 보이는 순서(매출 많은 순)대로 1,2,3… 순위 숫자 */
  function paintRanks() {
    ['todayOwnerCards', 'ownerCards'].forEach(function (id) {
      var box = document.getElementById(id);
      if (!box) return;
      var cards = [].slice.call(box.children).filter(function (el) {
        return el.classList && el.classList.contains('owner-card');
      });
      cards.forEach(function (card, i) {
        var n = String(i + 1);
        if (card.dataset.rank !== n) card.dataset.rank = n;
        var av = card.querySelector('.owner-avatar');
        if (av && av.dataset.rank !== n) av.dataset.rank = n;
      });
    });
  }
  function ranksBoot() {
    var timer = null;
    var kick = function () { clearTimeout(timer); timer = setTimeout(paintRanks, 30); };
    ['todayOwnerCards', 'ownerCards'].forEach(function (id) {
      var box = document.getElementById(id);
      if (box) new MutationObserver(kick).observe(box, { childList: true, subtree: true });
    });
    document.querySelectorAll('.period-switch [data-period], [data-view]').forEach(function (b) {
      b.addEventListener('click', function () { setTimeout(paintRanks, 60); setTimeout(paintRanks, 300); });
    });
    paintRanks();
    [120, 400, 900].forEach(function (t) { setTimeout(paintRanks, t); });
  }

  /* ---- 세팅 구성: 3제 풀세팅 vs 클로르 단독 — 건수 기준으로 나누고 매출 기준을 함께 단다 ---- */
  function setupHTML(st, tr, opts) {
    if (!st.n) return '';
    opts = opts || {};
    var c = st.setup.chlor;
    var p3 = st.setupPct.three, pc = st.setupPct.chlor;
    var a3 = st.setupAmtPct.three, ac = st.setupAmtPct.chlor;
    var team = tr ? tr.threePct : 0;
    var meta = opts.meta || ((analysisPeriod === 'month' ? '이번 달 ' : '최근 90일 ') + st.n + '건 · 팀 평균 3제 ' + team + '%');
    var cells = SETUP_KEYS.map(function (k) {
      return '<div class="plus-setup-cell is-' + k + '"><span><i></i>' + SETUP_LABEL[k] + '</span>' +
        '<b>' + st.setup[k] + '<small>건</small></b><em>' + st.setupPct[k] + '%</em></div>';
    }).join('');
    var bar = SETUP_KEYS.map(function (k) {
      return '<i class="is-' + k + '" style="flex:' + st.setup[k] + ' 0 0"></i>';
    }).join('');
    var tagHTML = '';
    if (tr && opts.tag !== false) {
      var above = p3 >= team;
      var tone = above && a3 >= 60 && st.n >= 3 ? 'is-strong' : (above ? 'is-good' : 'is-open');
      var badge = tone === 'is-strong' ? '장점' : (tone === 'is-good' ? '팀 평균 이상' : '다음 액션');
      var tag;
      if (st.n < 3) {
        /* 건수가 너무 적은 달은 장점으로 단정하지 않는다 */
        tone = 'is-good';
        badge = '표본 적음';
        tag = (analysisPeriod === 'month' ? '이번 달 ' : '최근 90일 ') + st.n + '건뿐 — 3제 세팅 ' + p3 + '% · 클로르 단독 ' + c + '건';
      } else if (tone === 'is-strong') {
        tag = '3제 세팅 ' + p3 + '% — 팀 평균(' + team + '%)보다 높고, 매출의 ' + a3 + '%가 3제 · 풀세팅 처방 전환 장점';
      } else if (tone === 'is-good') {
        tag = '3제 세팅 ' + p3 + '% — 팀 평균(' + team + '%)보다 높은 풀세팅 비중';
      } else {
        tag = '클로르 단독 ' + c + '건(' + pc + '%) — 클로르 단독 처방처에 3제 세팅 제안 여지';
      }
      tagHTML = '<p class="plus-setup-tag ' + tone + '"><b>' + badge + '</b><span>' + esc(tag) + '</span></p>';
    }
    return '<div class="plus-setup">' +
      '<div class="plus-setup-head"><b>세팅 구성</b><em>' + esc(meta) + '</em></div>' +
      '<div class="plus-setup-cells">' + cells + '</div>' +
      '<div class="plus-setup-bar">' + bar + '</div>' + tagHTML +
      '<div class="plus-setup-note">3제 = 세파·아목 + 록소·나프록소 + 모사·알마펜이 한 처방에 들어간 경우(클로르가 붙어도 3제) · ' +
        '매출 기준 3제 ' + a3 + '% · 클로르 단독 ' + ac + '%</div>' +
    '</div>';
  }
  function briefHTML(me, st, br, tr, P) {
    var hqCount = {}, hqOrder = [];
    br.rows.forEach(function (r) {
      if (!(r.hq in hqCount)) { hqCount[r.hq] = 0; hqOrder.push(r.hq); }
      hqCount[r.hq]++;
    });
    hqOrder.sort(function (a, b) { return hqCount[b] - hqCount[a]; });
    var hqText = hqOrder.map(function (h) { return h.replace('영업본부', '') + ' ' + hqCount[h]; }).join(' · ');
    var coach = coachOf(me, st, br, tr);
    var top1 = PG[st.top[0]], top2 = PG[st.top[1]];
    return '<div class="plus-card plus-brief">' +
      '<div class="plus-brief-head">' +
        '<div class="plus-brief-who">' + rankBadgeHTML(tr.rank, P.short) +
          '<div class="plus-brief-who-body"><div class="plus-brief-name">' + esc(me) + '<small>' + br.rows.length + '개 지점 담당</small></div>' +
          '<div class="plus-brief-hq">' + esc(hqText) + '</div>' +
          '<div class="plus-brief-figs">' +
            '<span>' + esc(P.short) + ' 매출 <b>' + man(st.amount) + '</b></span>' +
            '<span>신규 <b>' + st.newN + '건</b></span>' +
            '<span>증대 <b>' + st.growN + '건</b></span>' +
          '</div></div></div>' +
        '<div class="plus-brief-ratio"><span>신규 : 증대</span><strong>' + st.newShare + ' : ' + (100 - st.newShare) + '</strong>' +
          '<em>신규 ' + man(st.newAmt) + ' · 증대 ' + man(st.amount - st.newAmt) + '</em></div>' +
        '<div class="plus-brief-top"><span>주력 품목</span><strong>' + top1.name + ' · ' + top2.name + '</strong>' +
          '<em>' + st.mix[st.top[0]] + '% · ' + st.mix[st.top[1]] + '%</em></div>' +
      '</div>' +
      setupHTML(st, tr) +
      mixHTML(st, false, '품목 구성') +
      '<div class="plus-coach">' +
        '<p class="good"><b>강점</b><span>' + coach.good.map(esc).join(' · ') + '</span></p>' +
        '<p class="bad"><b>약점</b><span>' + coach.weak.map(esc).join(' · ') + '</span></p>' +
        '<p class="act"><b>다음 액션</b><span>' + esc(coach.action) + '</span></p>' +
      '</div>' +
    '</div>';
  }

  /* ---- 지점별 마지막 보고일 + 기간 매출·신규 (한 줄로 읽히는 표 하나) ---- */
  function shortHq(hq) { return String(hq || '').replace('영업본부', '').replace('본부', '') || '본부 미지정'; }
  function gapBadge(r) {
    if (!r.last) return '<span class="plus-gap none">기록 없음</span>';
    var tone = r.gap >= 30 ? 'gap' : (r.gap >= 14 ? 'slow' : 'ok');
    return '<span class="plus-gap ' + tone + '">D+' + r.gap + '</span>';
  }
  function branchTableHTML(br, P) {
    var body = br.rows.map(function (r) {
      var flag = r.low ? '<em class="plus-flag low">저조</em>' : '';
      return '<tr class="lc-' + r.status + (r.low ? ' lc-low' : '') + '">' +
        '<td class="strong"><span class="plus-branch-name">' + esc(r.b) + '</span>' + flag + '</td>' +
        '<td class="plus-hq-cell">' + esc(shortHq(r.hq)) + '</td>' +
        '<td class="num strong">' + (r.amt ? man(r.amt) : '<span class="plus-flat">-</span>') + '</td>' +
        '<td class="num strong plus-newcell">' + r.newN +
          '<em class="plus-cellsub">' + (r.growN ? '증대 ' + r.growN : '증대 0') + '</em></td>' +
        '<td class="num">' + (r.last ? mdw(r.last) : '<span class="plus-flat">기록 없음</span>') + '</td>' +
        '<td class="num">' + gapBadge(r) + '</td></tr>';
    }).join('');
    return '<div class="plus-table-wrap plus-branch-wrap"><table class="plus-table plus-branch-table"><thead><tr>' +
      '<th>지점</th><th>본부</th><th class="num">매출</th><th class="num">신규</th><th class="num">최근 보고</th><th class="num">경과(D+)</th>' +
    '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }
  function branchCardHTML(me, br, P) {
    return '<div class="plus-card plus-branchcard">' +
      '<div class="plus-card-head"><h3>지점별 ' + esc(P.short) + ' 실적</h3><span>' + esc(me) + ' 담당 ' + br.rows.length + '곳 · 오래 비운 지점부터</span></div>' +
      branchTableHTML(br, P) +
      '<div class="plus-note">매출과 신규 건수를 나란히 뒀습니다(이 기간 기준). 신규 칸 아래 작은 글씨는 증대 건수입니다. 경과(D+)는 마지막 보고일로부터 지난 일수입니다. ' +
        '14일 이상 주춤(노랑), 30일 이상 공백(빨강), 최근 90일 매출이 내 지점 평균의 60% 미만이면 저조로 표시합니다.</div>' +
    '</div>';
  }

  /* ---- 팀 참고 (담당자별 비교표 대신 한 줄) ---- */
  function teamRefHTML(me, tr, P) {
    var mine = tr.per.filter(function (x) { return x.name === me; })[0];
    var share = pct(mine ? mine.st.amount : 0, tr.team.amount);
    var avg = tr.team.amount / OWNERS.length;
    return '<div class="plus-card plus-teamref">' +
      '<div class="plus-teamref-main"><span class="plus-teamref-label">팀 참고</span>' +
        '<p>팀 ' + esc(P.short) + ' <b>' + man(tr.team.amount) + ' · ' + tr.team.n + '건</b> 중 내 몫 <b>' + share + '%</b></p></div>' +
      '<div class="plus-teamref-cells">' +
        '<div><span>매출 순위</span><b>' + tr.rank + '위</b><em>/ ' + OWNERS.length + '명</em></div>' +
        '<div><span>팀 평균 대비</span><b>' + (mine && avg ? signedPct(mine.st.amount / avg) : '-') + '</b><em>매출</em></div>' +
        '<div><span>3제 세팅</span><b>' + tr.team.setupPct.three + '%</b><em>팀 평균</em></div>' +
      '</div>' +
      '<div class="plus-teamref-note">다른 담당자 성적표는 표시하지 않습니다</div>' +
    '</div>';
  }

  /* ---- 다음 달 수거 예정 분석: 어느 지점이 많은지 + 품목 구성 ---- */
  function nextMonthCardHTML(me) {
    var title = monthLabel(NEXT_MONTH);
    var head = '<div class="plus-card-head"><h3>다음 달 수거 예정 분석</h3><span>' + title + ' 수거 기준</span></div>';
    var list = REPORTS.filter(function (r) { return r.owner === me && r.coll === NEXT_MONTH; });
    if (!list.length) {
      return '<div class="plus-card plus-nextmonth">' + head +
        '<div class="plus-empty">다음 달 수거 예정 건이 없습니다.</div>' +
        '<div class="plus-note">보고서의 수거 예정월이 ' + title + '인 건이 아직 없습니다. 이번 달 보고가 쌓이면 여기에 자동으로 채워집니다.</div></div>';
    }
    var st = statOf(list);
    var byB = {};
    list.forEach(function (r) {
      var k = r.branch || '지점 미지정';
      var o = byB[k] || (byB[k] = { b: k, amt: 0, n: 0, newN: 0, growN: 0, clients: {} });
      o.amt += r.amount; o.n++;
      if (r.type === '신규') o.newN++; else o.growN++;
      if (r.client) o.clients[r.client] = 1;
    });
    var brows = Object.keys(byB).map(function (k) { return byB[k]; })
      .sort(function (a, b) { return (b.amt - a.amt) || (b.n - a.n); });
    var maxAmt = brows.length ? brows[0].amt : 1;
    var rows = brows.map(function (x) {
      return '<div class="plus-nx-row">' +
        '<div class="plus-nx-row-top"><span class="nm">' + esc(x.b) + '<small>' + Object.keys(x.clients).length + '곳</small></span>' +
          '<b>' + man(x.amt) + '</b><em>신규 ' + x.newN + (x.growN ? ' · 증대 ' + x.growN : '') + '</em></div>' +
        '<span class="bar"><i style="width:' + Math.max(3, Math.round(x.amt / maxAmt * 100)) + '%"></i></span>' +
      '</div>';
    }).join('');
    return '<div class="plus-card plus-nextmonth">' +
      '<div class="plus-card-head"><h3>다음 달 수거 예정 분석</h3><span>' + title + ' 수거 기준 · ' + st.n + '건 · ' + st.clientCount + '곳 치과</span></div>' +
      '<div class="plus-nx-sum">' +
        '<div><span>수거 예정 매출</span><b>' + man(st.amount) + '</b><em>' + st.n + '건 · ' + st.clientCount + '곳 치과</em></div>' +
        '<div><span>신규</span><b>' + st.newN + '건</b><em>' + man(st.newAmt) + '</em></div>' +
        '<div><span>증대</span><b>' + st.growN + '건</b><em>' + man(st.amount - st.newAmt) + '</em></div>' +
      '</div>' +
      '<div class="plus-nx-grid">' +
        '<div class="plus-nx-block">' +
          '<div class="plus-nx-blockhead"><b>어느 지점이 많은지</b><em>매출 많은 순 · 신규 건수 함께</em></div>' +
          '<div class="plus-nx-rows">' + rows + '</div>' +
        '</div>' +
        '<div class="plus-nx-block">' +
          setupHTML(st, null, { meta: title + ' 수거 ' + st.n + '건', tag: false }) +
          mixHTML(st, false, '품목 구성') +
        '</div>' +
      '</div>' +
      '<div class="plus-note">보고서의 수거 예정월이 ' + title + '인 건만 모았습니다. 지점 이름 옆 숫자는 그 지점의 거래처 수입니다.</div>' +
    '</div>';
  }

  function renderAnalysis() {
    var host = document.getElementById('plusAnalysis');
    if (!host) return;
    var me = headerOwner();
    analysisOwner = me;
    if (!me) { host.innerHTML = needOwnerHTML(); hydrateIcons(host); return; }
    var P = periodInfo();
    var st = ownerStat(me, P);
    var stPrev = statOf(REPORTS.filter(function (r) {
      return r.owner === me && r.date >= P.prevFrom && r.date <= P.prevTo;
    }));
    var br = branchRows(me, P);
    var tr = teamRef(me, P);
    host.innerHTML = periodSegHTML(P) + rangeLine(me, st, br, P) + kpisHTML(st, stPrev, br, P) +
      '<div class="plus-stack">' + briefHTML(me, st, br, tr, P) + branchCardHTML(me, br, P) +
      nextMonthCardHTML(me) + teamRefHTML(me, tr, P) + '</div>';
    hydrateIcons(host);
    host.querySelectorAll('#plusPeriodSeg [data-pmode]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (analysisPeriod === b.dataset.pmode) return;
        analysisPeriod = b.dataset.pmode;
        renderAnalysis();
      });
    });
  }

  /* ================= 3. 캘린더 + D-1/D-Day 알림 ================= */
  var SCHED_INDEX = 'mrplus.sched.ids';
  var SCHED_ITEM = 'mrplus.sched.item.';
  var SCHED_SEED_VER = 'mrplus.sched.seedver';
  var SEED_VER = '3';
  var ALERT_DISMISSED = 'mrplus.alert.dismissed';
  var CATS = ['회의', '견본·판촉', '방문', '교육', '휴가', '기타'];

  function readJSON(key, fallback) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { }
  }
  /* 처음 한 번만 기본 일정을 넣는다. 예전 버전이 넣던 개인 캘린더 일정은 걷어낸다. */
  function seedSchedules() {
    var ver = '';
    try { ver = localStorage.getItem(SCHED_SEED_VER) || ''; } catch (e) { }
    if (ver === SEED_VER) return;
    var ids = readJSON(SCHED_INDEX, []) || [];
    ids = ids.filter(function (id) {
      if (/^seed-(cal|user)-/.test(id)) {
        try { localStorage.removeItem(SCHED_ITEM + id); } catch (e) { }
        return false;
      }
      return true;
    });
    (D.schedules || []).forEach(function (s) {
      writeJSON(SCHED_ITEM + s.id, s);
      if (ids.indexOf(s.id) < 0) ids.push(s.id);
    });
    writeJSON(SCHED_INDEX, ids);
    try { localStorage.setItem(SCHED_SEED_VER, SEED_VER); } catch (e) { }
  }
  /* ---- MR 팀 포털 협업·운영 캘린더 복사 일정 ----
     https://mr-team-erp.vercel.app/ops/calendar 의 /api/calendar(월별) 응답을 2026-12-17에
     전 기간(2025-01~2028-12) 훑어 받은 전체 일정이다. 어느 기기·브라우저에서 열어도
     똑같이 보이도록 localStorage가 아니라 코드에 정식 일정으로 넣는다(읽기 전용).
     · 카테고리: 전체 팀회의·수도권팀 회의·중남부팀 회의·부사장 회의 → 회의, 교육 → 교육,
       마감/보고·기타 → 기타. 시간은 포털의 '오전/오후 hh:mm'을 24시간제로 바꿨다.
     · 메모: 포털 상세(본문·장소·참석)를 ' · '로 이어 붙였다. 작성자 진욱 성.
     · 날짜가 겹치는 전시회 참석(가멕스 2026-09-19·20)은 실서버 전시회 일정과 중복이면
       아래 mergePortalSchedules가 포털 쪽을 걸러 낸다. 연차(휴가) 일정은 포털에 없다. */
  var PORTAL_SCHEDULES = [
    { id: "erp-5d15976c", date: "2026-02-22", time: "", title: "송진영 주임 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-72188c76", date: "2026-03-07", time: "", title: "김태웅 주임 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-e92d1900", date: "2026-04-07", time: "", title: "이현욱 주임 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-f78731c4", date: "2026-05-09", time: "", title: "이승엽 주임 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-07429e2b", date: "2026-07-02", time: "11:00", title: "예산 물품 신청 기간", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-83d24619", date: "2026-07-03", time: "08:10", title: "제품 교육 - 유성진", cat: "교육", memo: "장소 화상회의 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-0b3b7de6", date: "2026-07-08", time: "09:00", title: "MR팀 전체회의", cat: "회의", memo: "장소 화상회의 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-532f01ca", date: "2026-07-10", time: "10:00", title: "부사장 대면회의", cat: "회의", memo: "장소 부사장실 · 참석 실장,팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-ae3c548b", date: "2026-07-13", time: "", title: "수도권 팀 전략회의", cat: "회의", memo: "실적 중간 점검 · 장소 화상회의 · 참석 수도권팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-3a8fbe2c", date: "2026-07-15", time: "08:30", title: "7월 목표 진행 상황 브리핑", cat: "회의", memo: "장소 화상회의 · 참석 수도권팀", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-ad83bc94", date: "2026-07-22", time: "14:00", title: "MR 대면회의", cat: "회의", memo: "장소 부사장님실 · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-38ad53b0", date: "2026-07-30", time: "08:20", title: "수도권팀 마감 보고", cat: "회의", memo: "마감보고 및 8월 계획 · 장소 화상회의 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-9717016f", date: "2026-08-05", time: "", title: "7월 실적 리뷰", cat: "기타", memo: "7월 실적 리뷰 및 8월 영업계획 · 장소 본사 · 참석 MR팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-4d35ff4e", date: "2026-08-06", time: "", title: "성진욱 팀장 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-5f0fe138", date: "2026-08-09", time: "", title: "제성규 주임 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-2b932bf2", date: "2026-08-11", time: "09:30", title: "수도권팀 오프라인 회의", cat: "회의", memo: "7월 리뷰 및 8월 전략 회의 · 장소 본사 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-776c27e1", date: "2026-08-12", time: "", title: "부사장 회의", cat: "회의", memo: "장소 본사 · 참석 MR실장 및 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-ae2c5e0b", date: "2026-08-12", time: "08:20", title: "cp 규정 안내", cat: "교육", memo: "김효중 팀장 주관 제품설명회 식대 바뀐 규정 교육 · 장소 화상회의 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-df11fdb0", date: "2026-08-13", time: "09:30", title: "중남부팀 회의", cat: "회의", memo: "장소 부산 · 참석 중남부팀", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-06834d33", date: "2026-08-26", time: "", title: "부사장 회의", cat: "회의", memo: "장소 본사 · 참석 MR실장및 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-bced0c03", date: "2026-08-28", time: "18:00", title: "8월 예상 매출 송부", cat: "기타", memo: "MR실 안내 — 8월 처방통계 마감 일정. · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-e0314108", date: "2026-08-31", time: "18:00", title: "8월 처방통계 입력 마감", cat: "기타", memo: "확인 사항 / - 거래처 등급설정: 8월 폐업처·이탈처 체크 / - 처방통계: 누락 없이 입력 / - 신규거래처: 처방사진 빠짐없이 전송 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-b2ce9312", date: "2026-09-01", time: "11:00", title: "9월 견본품 신청 마감 (1차)", cat: "기타", memo: "신청 품목: 판촉물, 샘플, 의약품, 디스펜서, 여행키트 / 9/21부터 추석연휴로 모든 배송이 어려울 수 있으니 9월 초에 미리 신청. · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-a3e6b18d", date: "2026-09-01", time: "14:00", title: "8월 마감 매출 송부", cat: "기타", memo: "MR실 안내 — 8월 처방통계 마감 일정. · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-4099c755", date: "2026-09-04", time: "", title: "MR실 워크샵 (1일차)", cat: "기타", memo: "9/4~9/5 1박 2일 워크샵. · 장소 대부도 · 참석 MR실 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-5cc73603", date: "2026-09-05", time: "", title: "MR실 워크샵 (2일차)", cat: "기타", memo: "9/4~9/5 1박 2일 워크샵. · 장소 대부도 · 참석 MR실 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-7b5b72a3", date: "2026-09-07", time: "", title: "영업회의 (성공사례 발표)", cat: "기타", memo: "성공사례 발표. · 참석 실장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-4399f0bb", date: "2026-09-09", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-de71a845", date: "2026-09-15", time: "11:00", title: "9월 견본품 신청 마감 (2차)", cat: "기타", memo: "신청 품목: 판촉물, 샘플, 의약품, 디스펜서, 여행키트 / 9/21부터 추석연휴로 모든 배송이 어려울 수 있으니 9월 초에 미리 신청. · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-d9662d72", date: "2026-09-19", time: "08:30", title: "가멕스 전시회 (토)", cat: "기타", memo: "9/19~9/20 전시회 · 08:30~18:00. 토요일 참석: 성진욱, 송진영, 김무영, 이현욱 · 참석 성진욱, 송진영, 김무영, 이현욱", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-e0bcc906", date: "2026-09-20", time: "08:30", title: "가멕스 전시회 (일)", cat: "기타", memo: "9/19~9/20 전시회 · 08:30~18:00. 일요일 참석: 제성규, 이승엽, 김태홍 · 참석 제성규, 이승엽, 김태홍", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-3a941271", date: "2026-09-23", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-c2641fb6", date: "2026-10-08", time: "", title: "인센티브 조정 시작", cat: "기타", memo: "인센티브 조정 10/8~10/13 · 13일 확정 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-2740ed87", date: "2026-10-13", time: "", title: "인센티브 확정", cat: "기타", memo: "인센티브 조정 10/8~10/13 · 13일 확정 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-941c1403", date: "2026-10-14", time: "", title: "중남부팀 회의", cat: "회의", memo: "참석 중남부팀", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-bf1fd3e1", date: "2026-10-14", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-ecc82e5a", date: "2026-10-19", time: "", title: "수도권팀 회의", cat: "회의", memo: "참석 수도권팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-aa4d56f9", date: "2026-10-20", time: "08:20", title: "거래처정보조사 가이드 화상회의 (본부 배포)", cat: "회의", memo: "장소 화상회의 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-f618b9ae", date: "2026-10-21", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-03ee9a50", date: "2026-11-03", time: "11:00", title: "11월 견본품 신청 마감 (1차)", cat: "기타", memo: "신청 품목: 판촉물, 샘플, 의약품, 디스펜서, 여행키트 / MR 타계정 입력: 샘플, 디스펜서 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-27aff559", date: "2026-11-07", time: "", title: "김무영 주임 생일", cat: "기타", memo: "참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-d1a378e1", date: "2026-11-11", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-d96a5d05", date: "2026-11-17", time: "11:00", title: "11월 견본품 신청 마감 (2차)", cat: "기타", memo: "신청 품목: 판촉물, 샘플, 의약품, 디스펜서, 여행키트 / MR 타계정 입력: 샘플, 디스펜서 · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-2c91ca6e", date: "2026-11-25", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-94a94504", date: "2026-12-09", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-3631aa12", date: "2026-12-11", time: "14:00", title: "MR실 워크샵 및 송년회", cat: "회의", memo: "■ 진행 순서 / 1. PM 내년도 사업계획 공유 및 집체교육 / 2. 담당자별 실적 보고 및 내년도 계획 발표 (1인 5분 내외) / 3. 송년회 만찬 (장소 추후 공지) / 4. 만찬 후 해산 / 전원 참석 부탁드립니다. · 장소 본사 (회의실 추후 공지) · 참석 MR팀 전체", notify: false, readonly: true, source: "MR 팀 포털" },
    /* 2026-12-18 견본품 최종 마감 — 포털에 없는 건이라 2026-12-17에 직접 코드로 넣었다.
       10시 마감인데 09:00 칸에 세워 둔다(읽기 전용).
       메모는 마감 안내만 남긴다 — 거래처별로 챙길 품목은 개인 메모라 여기에 두지 않는다. */
    { id: "plus-2026-12-18-sample", date: "2026-12-18", time: "09:00", title: "12월 견본품 최종 신청 마감 (10시까지)", cat: "견본·판촉", memo: "G-ERP 12월 견본품 최종 신청 마감 (오전 10시까지)", notify: true, readonly: true, source: "MR 일일보고" },
    { id: "erp-2c98ba33", date: "2026-12-23", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-94e2fcec", date: "2027-01-13", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-a527a7a1", date: "2027-01-27", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-2d4026eb", date: "2027-02-10", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-422194e5", date: "2027-02-24", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-a31a447f", date: "2027-03-10", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-9cd56226", date: "2027-03-24", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-6f891143", date: "2027-04-14", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-e3752778", date: "2027-04-28", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-04136caa", date: "2027-05-12", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-875ce8e8", date: "2027-05-26", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-11961e8d", date: "2027-06-09", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-a0455ebd", date: "2027-06-23", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-204cf971", date: "2027-07-14", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-43ef775b", date: "2027-07-28", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-e368b4b4", date: "2027-08-11", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-6f564cf5", date: "2027-08-25", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-c9c2642b", date: "2027-09-08", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
    { id: "erp-55d6a5be", date: "2027-09-22", time: "14:00", title: "부사장님 회의", cat: "회의", memo: "정기 회의 — 매월 둘째·넷째 수요일. 변동 시 해당 일정만 수정. · 참석 실장, 각 팀장", notify: false, readonly: true, source: "MR 팀 포털" },
  ];
  /* ---- MR 팀 포털 일정 합치기 ---- */
  function portalSchedKey(s) {
    return String(s && s.date || '') + '|' + String(s && s.title || '').replace(/\s+/g, '').toLowerCase();
  }
  function mergePortalSchedules(items) {
    var list = (items || []).slice();
    var seen = {}, exhibitionDates = {};
    list.forEach(function (s) {
      if (!s) return;
      seen[portalSchedKey(s)] = true;
      if (s.source === '전시회 참석') exhibitionDates[s.date] = true;
    });
    PORTAL_SCHEDULES.forEach(function (s) {
      /* 같은 날 이미 전시회 참석 일정(전시회 화면)이 있으면 포털의 전시회 일정은 넣지 않는다 */
      if (exhibitionDates[s.date] && String(s.title || '').indexOf('전시회') >= 0) return;
      if (seen[portalSchedKey(s)]) return;
      seen[portalSchedKey(s)] = true;
      list.push(s);
    });
    return list;
  }
  function loadSchedules() {
    seedSchedules();
    var ids = readJSON(SCHED_INDEX, []) || [];
    var items = ids.map(function (id) { return readJSON(SCHED_ITEM + id, null); }).filter(Boolean);
    /* 실서버: 사이트가 이미 가진 일정(전시회 참석·휴일)을 그대로 얹는다(읽기 전용) */
    if (LIVE && typeof window.PLUS_LIVE_SCHEDULES === 'function') {
      try { items = items.concat(window.PLUS_LIVE_SCHEDULES() || []); } catch (e) {}
    }
    /* 포털 복사 일정(PORTAL_SCHEDULES) — 전시회 참석과 겹치면 포털 쪽을 거른다 */
    items = mergePortalSchedules(items);
    return items.sort(function (a, b) {
      return (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'));
    });
  }
  function saveSchedule(item) {
    writeJSON(SCHED_ITEM + item.id, item);
    var ids = readJSON(SCHED_INDEX, []) || [];
    if (ids.indexOf(item.id) < 0) { ids.push(item.id); writeJSON(SCHED_INDEX, ids); }
  }
  function removeSchedule(id) {
    var ids = (readJSON(SCHED_INDEX, []) || []).filter(function (x) { return x !== id; });
    writeJSON(SCHED_INDEX, ids);
    try { localStorage.removeItem(SCHED_ITEM + id); } catch (e) { }
  }
  function makeId() { return 'sch-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6); }

  function catsFor(item) { return item.cat || '기타'; }
  function timeText(item) { return item.time ? item.time : '종일'; }
  function catTagClass(cat) {
    return cat === '회의' ? 'blue' : (cat === '견본·판촉' ? 'amber' : (cat === '방문' ? 'done' : 'gray'));
  }

  /* ---- 캘린더에 추가: 새 창이 아니라 지금 화면에서 구글 캘린더 등록 화면으로 넘어간다 ---- */
  function addMinutes(time, mins) {
    var p = time.split(':'), h = Number(p[0]), m = Number(p[1]) + mins;
    h += Math.floor(m / 60); m = m % 60;
    return pad(h % 24) + ':' + pad(m);
  }
  function gcalURL(item) {
    var day = String(item.date || '').replace(/-/g, '');
    var dates, ctz = '';
    if (item.time) {
      dates = day + 'T' + item.time.replace(':', '') + '00/' + day + 'T' + addMinutes(item.time, 60).replace(':', '') + '00';
      ctz = '&ctz=Asia/Seoul';
    } else {
      dates = day + '/' + addDays(item.date, 1).replace(/-/g, '');
    }
    var details = [];
    if (catsFor(item)) details.push('[' + catsFor(item) + ']');
    if (item.memo) details.push(item.memo);
    details.push('MR 일일보고 일정');
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE' +
      '&text=' + encodeURIComponent(item.title || '') +
      '&dates=' + dates +
      '&details=' + encodeURIComponent(details.join(' · ')) + ctz;
  }
  function calBtn(item) {
    return '<a class="btn plus-cal" href="' + esc(gcalURL(item)) + '" title="구글 캘린더에 이 일정 추가">' +
      '<i data-icon="calendar-days" aria-hidden="true"></i>캘린더에 추가</a>';
  }

  /* 캘린더 D-1·당일 일정 배너는 ‘알림 설정(보고 미완료 푸시)’과 무관하다.
     일정마다 붙는 notify 플래그(일정 수정 창의 ‘하루 전·당일 알림’)만 본다. */
  function alertItems() {
    var scheds = loadSchedules();
    var today = scheds.filter(function (s) { return s.date === TODAY && s.notify !== false; });
    var tomorrow = scheds.filter(function (s) { return s.date === addDays(TODAY, 1) && s.notify !== false; });
    return { today: today, tomorrow: tomorrow };
  }
  /* 본문 위 '다가오는 일정' 한 줄 띠 — 오늘(D-Day)·내일(D-1) 알림 일정이 있을 때만 보인다.
     없는 날은 띠 자체가 숨는다(2026-12-17 확정: 평소 1번안 · 전날 3번안).
     같은 내용을 plusAlertBar 가 따로 띄우지 않는다 — 띠 하나로 통합했다. */
  function renderAlertBar() {
    var bar = document.getElementById('plusAlertBar');
    if (!bar) return;
    var it = alertItems();
    var first = it.today[0] || it.tomorrow[0];
    if (!first) {
      bar.classList.remove('active');
      bar.innerHTML = '';
      bar.removeAttribute('data-day');
      bar.__day = '';
      return;
    }
    var count = it.today.length + it.tomorrow.length;
    var when = (first.date === TODAY ? '오늘' : '내일') + ' ' + timeText(first);
    bar.__day = first.date;
    bar.setAttribute('data-day', first.date);
    bar.setAttribute('aria-label', '다가오는 일정 — ' + when + ' ' + (first.title || '') + (count > 1 ? ' 외 ' + (count - 1) + '건' : '') + '. 캘린더에서 보기');
    bar.title = '눌러서 그 날 일정 보기 — ' + (first.title || '');
    bar.classList.add('active');
    bar.innerHTML =
      '<span class="plus-strip-ico"><i data-icon="calendar-days" aria-hidden="true"></i></span>' +
      '<span class="plus-strip-when">' + esc(when) + '</span>' +
      '<span class="plus-strip-title">' + esc(first.title || '일정') + '</span>' +
      (count > 1 ? '<span class="plus-strip-more">외 ' + (count - 1) + '건</span>' : '') +
      '<i class="plus-strip-arrow" data-icon="chevron-right" aria-hidden="true"></i>';
    hydrateIcons(bar);
  }
  /* 띠를 누르면 그 날짜 상세 팝업이 열린다(없으면 캘린더 화면으로). */
  function bindAlertStrip() {
    var bar = document.getElementById('plusAlertBar');
    if (!bar || bar.__stripBound) return;
    bar.__stripBound = true;
    bar.addEventListener('click', function () {
      if (!bar.classList.contains('active')) return;
      var day = bar.__day || bar.getAttribute('data-day') || '';
      if (window.closeAdminMenu) window.closeAdminMenu();
      if (window.setActiveView) window.setActiveView('schedule', true);
      renderSchedule();
      if (day) openDay(day);
    });
  }
  function openAlert(mode) {
    var overlay = document.getElementById('plusAlertOverlay');
    if (!overlay) return;
    var scheds = loadSchedules().filter(function (s) { return s.notify !== false; });
    var todayItems = [], tomorrowItems = [];
    var tomorrow = addDays(TODAY, 1);
    if (mode === 'dday') {
      todayItems = scheds.filter(function (s) { return s.date === TODAY; });
    } else if (mode === 'd1') {
      tomorrowItems = scheds.filter(function (s) { return s.date === tomorrow; });
    } else {
      todayItems = scheds.filter(function (s) { return s.date === TODAY; });
      tomorrowItems = scheds.filter(function (s) { return s.date === tomorrow; });
      /* 사이트를 열 때 저절로 뜼는 팝업 — 띄울 일정이 없으면 조용히 넘어간다 */
      if (!todayItems.length && !tomorrowItems.length) return;
    }
    /* 미리보기 버튼(D-1·D-Day)은 눌렀을 때 반드시 뭔가 떠야 한다 —
       그 날 일정이 없으면 ‘일정 없음’ 안내 팝업을 띄운다(2026-12-17). */
    if (!todayItems.length && !tomorrowItems.length) { openAlertEmpty(overlay, mode); return; }
    var hero = tomorrowItems[0] || todayItems[0];
    var isTomorrow = tomorrowItems.length > 0;
    var dayWord = isTomorrow ? '내일' : '오늘';
    var dayTag = isTomorrow ? 'D-1' : 'D-Day';
    var eyebrow = (mode === 'dday' ? 'D-DAY · 오늘' : mode === 'd1' ? 'D-1 · 내일' : dayTag + ' · ' + dayWord) + ' ' + mdw(hero.date) + ' 일정';
    var title = dayWord + ' ' + mdw(hero.date) + ' ' + timeText(hero) + ' · ' + hero.title;
    var rows = [];
    tomorrowItems.forEach(function (s) {
      rows.push('<div class="plus-alert-item"><div><strong>' + esc(timeText(s) + ' ' + s.title) + '</strong><span>내일 ' + mdw(s.date) + ' · ' + esc(catsFor(s)) + (s.memo ? ' · ' + esc(s.memo) : '') + '</span></div>' + calBtn(s) + '</div>');
    });
    todayItems.forEach(function (s) {
      rows.push('<div class="plus-alert-item"><div><strong>' + esc(timeText(s) + ' ' + s.title) + '</strong><span>오늘 ' + mdw(s.date) + ' · ' + esc(catsFor(s)) + (s.memo ? ' · ' + esc(s.memo) : '') + '</span></div>' + calBtn(s) + '</div>');
    });
    overlay.innerHTML = '<div class="plus-alert-box" role="dialog" aria-modal="true" aria-labelledby="plusAlertTitle">' +
      '<div class="plus-alert-top"><div class="plus-alert-eyebrow"><i data-icon="bell" aria-hidden="true"></i>' + eyebrow + '</div>' +
      '<h3 id="plusAlertTitle">' + esc(title) + '</h3>' +
      '<div class="plus-alert-sub">' + (tomorrowItems.length ? '하루 전 미리 알림이에요. 일정과 준비물을 확인해 두세요.' : '오늘 일정이에요. 잊지 말고 챙기세요.') + '</div></div>' +
      '<div class="plus-alert-list">' + rows.join('') + '</div>' +
      '<div class="plus-alert-actions"><button type="button" class="btn" id="plusAlertSnooze">오늘 하루 닫기</button>' +
      '<button type="button" class="btn" id="plusAlertGo">캘린더 보기</button>' +
      '<button type="button" class="btn primary" id="plusAlertClose">확인</button></div></div>';
    overlay.classList.add('active');
    hydrateIcons(overlay);
    overlay.querySelector('#plusAlertClose').addEventListener('click', function () { overlay.classList.remove('active'); });
    overlay.querySelector('#plusAlertSnooze').addEventListener('click', function () {
      try { localStorage.setItem(ALERT_DISMISSED, TODAY); } catch (e) { }
      overlay.classList.remove('active');
    });
    overlay.querySelector('#plusAlertGo').addEventListener('click', function () {
      overlay.classList.remove('active');
      goSchedule();
    });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.classList.remove('active'); });
  }
  /* D-1·D-Day 알림 미리보기를 눌렀는데 그 날 일정이 없을 때 — 버튼이 무반응이면 안 되므로
     ‘일정 없음’ 안내 팝업을 띄우고, 바로 그 날 일정을 추가할 수 있게 한다(2026-12-17). */
  function openAlertEmpty(overlay, mode) {
    var when = mode === 'd1' ? addDays(TODAY, 1) : TODAY;
    var word = mode === 'd1' ? '내일' : '오늘';
    var tag = mode === 'd1' ? 'D-1 · 내일' : 'D-DAY · 오늘';
    overlay.innerHTML = '<div class="plus-alert-box" role="dialog" aria-modal="true" aria-labelledby="plusAlertTitle">' +
      '<div class="plus-alert-top"><div class="plus-alert-eyebrow"><i data-icon="bell" aria-hidden="true"></i>' + tag + ' ' + mdw(when) + ' 일정</div>' +
      '<h3 id="plusAlertTitle">' + word + ' 예정된 일정이 없습니다</h3>' +
      '<div class="plus-alert-sub">' + word + ' 알림으로 띄울 일정이 아직 없어요. 일정을 넣으면 하루 전·당일에 이렇게 알려 드립니다.</div></div>' +
      '<div class="plus-alert-actions"><button type="button" class="btn" id="plusAlertAdd">' + word + ' 일정 추가</button>' +
      '<button type="button" class="btn" id="plusAlertGo">캘린더 보기</button>' +
      '<button type="button" class="btn primary" id="plusAlertClose">확인</button></div></div>';
    overlay.classList.add('active');
    hydrateIcons(overlay);
    overlay.querySelector('#plusAlertClose').addEventListener('click', function () { overlay.classList.remove('active'); });
    overlay.querySelector('#plusAlertGo').addEventListener('click', function () {
      overlay.classList.remove('active');
      goSchedule();
    });
    overlay.querySelector('#plusAlertAdd').addEventListener('click', function () {
      overlay.classList.remove('active');
      openForm(null, when);
    });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.classList.remove('active'); });
  }
  function maybeAutoAlert() {
    var dismissed = '';
    try { dismissed = localStorage.getItem(ALERT_DISMISSED) || ''; } catch (e) { }
    if (dismissed === TODAY) return;
    var it = alertItems();
    if (!it.today.length && !it.tomorrow.length) return;
    setTimeout(function () { openAlert('auto'); }, 450);
  }
  function goSchedule() {
    if (window.setActiveView) {
      window.setActiveView('schedule', true);
      renderSchedule();
    }
  }

  /* 아이콘 — 심볼은 이 문서가 아니라 assets/workspace-icons.svg 에 있다.
     예전에는 <use href="#menu"> 로 걸어 두어 실서버에서 빈 네모만 보였다(경로를 맞춘다). */
  var ICON_SPRITE = 'assets/workspace-icons.svg';
  function iconHref(name) {
    var inline = document.getElementById(name);
    if (inline && inline.tagName && inline.tagName.toLowerCase() === 'symbol') return '#' + name;
    return ICON_SPRITE + '#' + name;
  }
  function hydrateIcons(root) {
    (root || document).querySelectorAll('i[data-icon]').forEach(function (el) {
      var name = el.dataset.icon;
      el.outerHTML = '<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="' + iconHref(name) + '"></use></svg>';
    });
  }

  /* ---- 삭제 확인 / 수정 모달 ---- */
  function askDelete(id) {
    var ov = document.getElementById('plusConfirmOverlay');
    var item = readJSON(SCHED_ITEM + id, null);
    if (!ov) { removeSchedule(id); renderSchedule(); renderAlertBar(); return; }
    ov.innerHTML = '<div class="plus-confirm-box" role="alertdialog" aria-modal="true" aria-labelledby="plusConfirmTitle">' +
      '<h3 id="plusConfirmTitle">정말 삭제할까요?</h3>' +
      '<p class="plus-confirm-target">' + esc(item ? mdw(item.date) + ' ' + timeText(item) + ' · ' + item.title : '이 일정') + '</p>' +
      '<p class="plus-confirm-sub">삭제하면 되돌릴 수 없습니다.</p>' +
      '<div class="plus-confirm-actions"><button type="button" class="btn" id="plusConfirmCancel">취소</button>' +
      '<button type="button" class="btn danger" id="plusConfirmOk">삭제</button></div></div>';
    ov.classList.add('active');
    var close = function () { ov.classList.remove('active'); ov.innerHTML = ''; };
    ov.querySelector('#plusConfirmCancel').addEventListener('click', close);
    ov.querySelector('#plusConfirmOk').addEventListener('click', function () {
      close();
      removeSchedule(id);
      renderSchedule();
      renderAlertBar();
      if (dayOpen) openDay(dayOpen);
    });
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
  }
  /* ---- 날짜 상세 모달: 그 날 일정 + 캘린더 추가·수정·삭제 ---- */
  function dowOf(date) { return DOW[parseDate(date).getDay()]; }
  function byTime(a, b) { return (a.time || '99:99').localeCompare(b.time || '99:99'); }
  function dayTagHTML(date) {
    var diff = dayDiff(TODAY, date);
    if (diff === 0) return '<span class="plus-tag accent">오늘</span>';
    if (diff === 1) return '<span class="plus-tag blue">내일 · D-1</span>';
    if (diff > 1) return '<span class="plus-tag gray">D-' + diff + '</span>';
    return '<span class="plus-tag gray">지난 일정</span>';
  }
  function closeDay() {
    dayOpen = '';
    var ov = document.getElementById('plusDayOverlay');
    if (ov) { ov.classList.remove('active'); ov.innerHTML = ''; }
  }
  function openDay(date) {
    var ov = document.getElementById('plusDayOverlay');
    if (!ov) return;
    dayOpen = date;
    var items = loadSchedules().filter(function (s) { return s.date === date; }).sort(byTime);
    var list = items.length ? items.map(function (s) {
      return '<div class="plus-day-item ' + catClass(catsFor(s)) + '">' +
        '<div class="plus-day-main">' +
          '<div class="plus-day-title"><em>' + esc(timeText(s)) + '</em>' + esc(s.title) + '</div>' +
          '<div class="plus-day-meta">' +
            '<span class="plus-tag ' + catTagClass(catsFor(s)) + '">' + esc(catsFor(s)) + '</span>' +
            (s.memo ? '<span>' + esc(s.memo) + '</span>' : '') +
            (s.notify !== false ? '<span>D-1·당일 알림</span>' : '') +
            '<span>출처 · ' + esc(s.source || '직접 등록') + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="plus-day-actions">' + calBtn(s) +
          (s.readonly
            ? '<span class="plus-tag gray">사이트 일정</span>'
            : '<button type="button" class="btn" data-edit="' + esc(s.id) + '">수정</button>' +
              '<button type="button" class="btn danger" data-del="' + esc(s.id) + '">삭제</button>') +
        '</div></div>';
    }).join('') : '<div class="plus-day-empty">이 날은 등록된 일정이 없습니다.<br>아래에서 바로 추가해 보세요.</div>';
    ov.innerHTML = '<div class="plus-day-box" role="dialog" aria-modal="true" aria-labelledby="plusDayTitle">' +
      '<div class="plus-day-head"><div>' +
        '<span class="plus-day-eyebrow">' + esc(date.slice(0, 4) + '년 ' + Number(date.slice(5, 7)) + '월') + '</span>' +
        '<h3 id="plusDayTitle">' + Number(date.slice(8, 10)) + '일 (' + dowOf(date) + ') ' + dayTagHTML(date) + '</h3>' +
      '</div><button type="button" class="plus-x" id="plusDayClose" aria-label="닫기">✕</button></div>' +
      leaveBlockHTML(date) +
      '<div class="plus-day-list">' + list + '</div>' +
      '<div class="plus-day-foot"><button type="button" class="btn primary" id="plusDayAdd"><i data-icon="plus" aria-hidden="true"></i>이 날 일정 추가</button>' +
      '<span class="helper">추가·수정한 일정은 이 브라우저에 저장됩니다.</span></div></div>';
    ov.classList.add('active');
    hydrateIcons(ov);
    ov.querySelector('#plusDayClose').addEventListener('click', closeDay);
    ov.querySelector('#plusDayAdd').addEventListener('click', function () { openForm(null, date); });
    ov.querySelectorAll('[data-edit]').forEach(function (b) {
      b.addEventListener('click', function () { openForm(b.dataset.edit); });
    });
    ov.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', function () { askDelete(b.dataset.del); });
    });
    ov.addEventListener('click', function (e) { if (e.target === ov) closeDay(); });
  }

  /* ---- 연차 상세: '연차' 배지를 눌렀을 때 — 누가, 몇 일부터 몇 일까지 ---- */
  function openLeaveDay(date) {
    var ov = document.getElementById('plusDayOverlay');
    if (!ov) return;
    loadDayStatus();
    dayOpen = date;
    var list = leaveOwnersOn(date);
    var rows = list.length ? list.map(function (sp) {
      return '<div class="plus-day-item cat-leave"><div class="plus-day-main">' +
        '<div class="plus-day-title"><em>' + esc(sp.owner) + '</em>연차 ' + sp.days + '일</div>' +
        '<div class="plus-day-meta"><span class="plus-leave-range">' + esc(rangeText(sp, true, false)) + '</span>' +
        (sp.start === date ? '<span class="plus-tag gray">연차 시작일</span>' : '') +
        (sp.end === date ? '<span class="plus-tag gray">연차 마지막 날</span>' : '') +
        '</div></div></div>';
    }).join('') : '<div class="plus-day-empty">이 날은 연차 기록이 없습니다.</div>';
    ov.innerHTML = '<div class="plus-day-box" role="dialog" aria-modal="true" aria-labelledby="plusLeaveTitle">' +
      '<div class="plus-day-head"><div>' +
        '<span class="plus-day-eyebrow">연차 · ' + esc(date.slice(0, 4) + '년 ' + Number(date.slice(5, 7)) + '월') + '</span>' +
        '<h3 id="plusLeaveTitle">' + Number(date.slice(8, 10)) + '일 (' + dowOf(date) + ') 연차 ' +
          (list.length ? list.length + '명' : '') + '</h3>' +
      '</div><button type="button" class="plus-x" id="plusLeaveClose" aria-label="닫기">✕</button></div>' +
      '<div class="plus-day-list">' + rows + '</div>' +
      '<div class="plus-day-foot"><button type="button" class="btn" id="plusLeaveDayOpen">이 날 일정 보기</button>' +
      '<span class="helper">연차는 일일보고 화면의 연차 저장에서 담당자·기간으로 등록합니다.</span></div></div>';
    ov.classList.add('active');
    hydrateIcons(ov);
    ov.querySelector('#plusLeaveClose').addEventListener('click', closeDay);
    ov.querySelector('#plusLeaveDayOpen').addEventListener('click', function () { openDay(date); });
    ov.addEventListener('click', function (e) { if (e.target === ov) closeDay(); });
  }
  window.PLUS_OPEN_LEAVE_DAY = openLeaveDay;

  /* ---- 일정 추가·수정: 같은 폼 하나 ---- */
  function openForm(id, presetDate) {
    var ov = document.getElementById('plusFormOverlay');
    if (!ov) return;
    var item = id ? readJSON(SCHED_ITEM + id, null) : null;
    if (id && !item) return;
    var cur = item || { date: presetDate || TODAY, time: '', title: '', cat: '회의', memo: '', notify: true };
    ov.innerHTML = '<form class="plus-edit-box" id="plusFormForm" role="dialog" aria-modal="true" aria-labelledby="plusFormTitle">' +
      '<div class="plus-edit-head"><h3 id="plusFormTitle">' + (item ? '일정 수정' : '일정 추가') + '</h3>' +
        '<button type="button" class="plus-x" id="plusFormClose" aria-label="닫기">✕</button></div>' +
      '<div class="plus-edit-grid">' +
        '<label>날짜<input type="date" name="date" required value="' + esc(cur.date) + '"></label>' +
        '<label>시간<input type="time" name="time" value="' + esc(cur.time || '') + '"></label>' +
        '<label class="full">제목<input type="text" name="title" required value="' + esc(cur.title || '') + '" placeholder="예: MR 송년회 / 판촉물 신청 마감"></label>' +
        '<label>구분<select name="cat">' + CATS.map(function (c) {
          return '<option value="' + esc(c) + '"' + (c === catsFor(cur) ? ' selected' : '') + '>' + esc(c) + '</option>';
        }).join('') + '</select></label>' +
        '<label>메모<input type="text" name="memo" value="' + esc(cur.memo || '') + '" placeholder="장소·준비물 등 (선택)"></label>' +
        '<label class="full plus-check"><input type="checkbox" name="notify"' + (cur.notify !== false ? ' checked' : '') + '> 하루 전(D-1)·당일(D-Day) 알림 띄우기</label>' +
      '</div>' +
      '<div class="plus-edit-actions"><button type="button" class="btn" id="plusFormCancel">취소</button>' +
        '<button type="submit" class="btn primary">' + (item ? '저장' : '일정 추가') + '</button></div></form>';
    ov.classList.add('active');
    var close = function () { ov.classList.remove('active'); ov.innerHTML = ''; };
    ov.querySelector('#plusFormClose').addEventListener('click', close);
    ov.querySelector('#plusFormCancel').addEventListener('click', close);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#plusFormForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      var title = String(fd.get('title') || '').trim();
      var date = String(fd.get('date') || '');
      if (!title || !date) return;
      saveSchedule({
        id: item ? item.id : makeId(), date: date, time: String(fd.get('time') || ''), title: title,
        cat: String(fd.get('cat') || '기타'), memo: String(fd.get('memo') || ''),
        notify: fd.get('notify') === 'on', source: item ? (item.source || '직접 등록') : '직접 등록'
      });
      close();
      renderSchedule();
      renderAlertBar();
      if (dayOpen) openDay(dayOpen);
    });
  }
  function openEdit(id) { openForm(id); }

  /* ================= v7 캘린더: 큰 월간 달력 ================= */
  var schedFilter = 'all';
  var calMonth = TODAY.slice(0, 7);
  var dayOpen = '';

  function monthTitleHTML(ym) { return ym.slice(0, 4) + '년 ' + Number(ym.slice(5, 7)) + '월'; }
  function shiftMonth(ym, n) {
    var d = parseDate(ym + '-01'); d.setMonth(d.getMonth() + n); return ymd(d).slice(0, 7);
  }
  function catClass(cat) {
    if (cat === '회의') return 'cat-meeting';
    if (cat === '견본·판촉') return 'cat-sample';
    if (cat === '방문') return 'cat-visit';
    if (cat === '교육') return 'cat-edu';
    if (cat === '휴가') return 'cat-leave';
    return 'cat-etc';
  }
  function passFilter(s) {
    if (schedFilter === 'all') return true;
    if (schedFilter === 'alert') return s.notify !== false;
    return catsFor(s) === schedFilter;
  }
  /* ---- 법정 공휴일 (2026~2027, 대체공휴일 포함) ----
     출처: 우주항공청 「2026년 월력요항」(2025-06-30) · 「2027년 월력요항」(2026-06-29) +
     노동절·제헌절 관공서 공휴일 지정(2026-04, 2026년부터 적용). 정부가 임시공휴일을
     따로 지정하면 그 날은 여기 없다 — 필요하면 이 표에 한 줄 더하면 된다. */
  var KR_HOLIDAYS = {
    '2026-01-01': '신정',
    '2026-02-16': '설 연휴', '2026-02-17': '설날', '2026-02-18': '설 연휴',
    '2026-03-01': '삼일절', '2026-03-02': '대체공휴일(삼일절)',
    '2026-05-01': '노동절', '2026-05-05': '어린이날',
    '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일(부처님오신날)',
    '2026-06-03': '전국동시지방선거', '2026-06-06': '현충일', '2026-07-17': '제헌절',
    '2026-08-15': '광복절', '2026-08-17': '대체공휴일(광복절)',
    '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
    '2026-10-03': '개천절', '2026-10-05': '대체공휴일(개천절)', '2026-10-09': '한글날',
    '2026-12-25': '성탄절',
    '2027-01-01': '신정',
    '2027-02-06': '설 연휴', '2027-02-07': '설날', '2027-02-08': '설 연휴', '2027-02-09': '대체공휴일(설날)',
    '2027-03-01': '삼일절',
    '2027-05-01': '노동절', '2027-05-03': '대체공휴일(노동절)', '2027-05-05': '어린이날',
    '2027-05-13': '부처님오신날', '2027-06-06': '현충일',
    '2027-07-17': '제헌절', '2027-07-19': '대체공휴일(제헌절)',
    '2027-08-15': '광복절', '2027-08-16': '대체공휴일(광복절)',
    '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
    '2027-10-03': '개천절', '2027-10-04': '대체공휴일(개천절)',
    '2027-10-09': '한글날', '2027-10-11': '대체공휴일(한글날)',
    '2027-12-25': '성탄절', '2027-12-27': '대체공휴일(성탄절)'
  };
  function holidayOf(date) { return KR_HOLIDAYS[date] || ''; }
  /* 칸에 들어가는 짧은 이름 — 좁은 칸에서도 이름이 보이게 */
  function holidayShort(name) {
    if (!name) return '';
    return String(name)
      .replace('대체공휴일(', '대체 ')
      .replace(')', '')
      .replace('전국동시지방선거', '지방선거')
      .replace('부처님오신날', '부처님오신날');
  }
  function md(date) { return Number(String(date).slice(5, 7)) + '/' + Number(String(date).slice(8, 10)); }

  /* ---- 달력 칸 표시: 연차 ----
     연차 기록은 하루씩 들어오므로, 이어진 날을 붙여 '몇 일 ~ 몇 일' 기간으로 만든다.
     (완료 표시는 넣지 않는다 — 캘린더에는 연차와 공휴일만 보여 준다) */
  var dayStatusCache = { map: {}, done: false, loading: false, stamp: 0 };
  function calOwnerNames() {
    return (window.ownerNames && window.ownerNames.length ? window.ownerNames : OWNERS).slice();
  }
  function loadDayStatus() {
    if (dayStatusCache.done || dayStatusCache.loading) return;
    var api = window.completionApi;
    if (typeof api !== 'function') return;
    var names = calOwnerNames();
    dayStatusCache.loading = true;
    Promise.all(names.map(function (n) {
      try { return Promise.resolve(api('GET', null, '?owner=' + encodeURIComponent(n))).catch(function () { return []; }); }
      catch (e) { return Promise.resolve([]); }
    })).then(function (lists) {
      var map = {};
      (lists || []).forEach(function (rows) {
        (rows || []).forEach(function (r) {
          if (!r || !r.date) return;
          var rec = map[r.date] || (map[r.date] = { done: {}, leave: {} });
          if (r.status === 'leave') rec.leave[r.owner] = true;
          else rec.done[r.owner] = true;
        });
      });
      dayStatusCache.map = map;
      dayStatusCache.stamp = Date.now();
      dayStatusCache.done = true;
      dayStatusCache.loading = false;
      renderSchedule();
    }).catch(function () { dayStatusCache.loading = false; });
  }
  function dayStatusOf(date) {
    var names = calOwnerNames();
    var rec = dayStatusCache.map[date];
    var leaveN = 0;
    if (rec) names.forEach(function (n) { if (rec.leave[n]) leaveN++; });
    return { leaveN: leaveN, total: names.length, leave: leaveN > 0 };
  }
  /* 연차 기록(날짜별) → 담당자별 연속 기간 */
  var leaveSpanCache = { stamp: -1, byOwner: null };
  function leaveSpansByOwner() {
    if (leaveSpanCache.stamp === dayStatusCache.stamp && leaveSpanCache.byOwner) return leaveSpanCache.byOwner;
    var map = dayStatusCache.map || {};
    var byOwner = {};
    Object.keys(map).forEach(function (date) {
      Object.keys((map[date] || {}).leave || {}).forEach(function (owner) {
        (byOwner[owner] = byOwner[owner] || []).push(date);
      });
    });
    Object.keys(byOwner).forEach(function (owner) {
      var days = byOwner[owner].slice().sort();
      var spans = [], cur = null;
      days.forEach(function (d) {
        if (cur && dayDiff(cur.end, d) === 1) { cur.end = d; cur.days += 1; return; }
        cur = { owner: owner, start: d, end: d, days: 1 };
        spans.push(cur);
      });
      byOwner[owner] = spans;
    });
    leaveSpanCache = { stamp: dayStatusCache.stamp, byOwner: byOwner };
    return byOwner;
  }
  function leaveOwnersOn(date) {
    var byOwner = leaveSpansByOwner(), out = [];
    Object.keys(byOwner).forEach(function (owner) {
      byOwner[owner].forEach(function (sp) { if (date >= sp.start && date <= sp.end) out.push(sp); });
    });
    return out.sort(function (a, b) {
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      return a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0;
    });
  }
  function rangeText(sp, withDow, withDays) {
    var head = md(sp.start) + (withDow ? '(' + dowOf(sp.start) + ')' : '');
    var tail = sp.start === sp.end ? '' : ' ~ ' + md(sp.end) + (withDow ? '(' + dowOf(sp.end) + ')' : '');
    return head + tail + (withDays ? ' · ' + sp.days + '일' : '');
  }
  /* 연차 배지 — 누르면 그날 연차인 사람과 연차 기간이 열린다(칸을 눌러도 상세에 함께 뜬다) */
  function dayMarkHTML(date, st) {
    if (!st.leave) return '';
    var list = leaveOwnersOn(date);
    var tip = list.length
      ? list.map(function (sp) { return sp.owner + ' ' + rangeText(sp, false, true); }).join(' · ')
      : '연차 ' + st.leaveN + '명';
    /* 공휴일 이름(KDX·성탄절)과 같은 작은 라벨 — '연차 1명'처럼 명수를 늘 적는다 */
    return '<span class="plus-cal-marks"><b class="leave" data-leave="' + date + '" title="' + esc(tip) + '">연차 ' +
      st.leaveN + '명</b></span>';
  }
  /* 날짜 상세에 붙는 연차 줄 — 누가, 몇 일부터 몇 일까지 */
  function leaveBlockHTML(date) {
    var list = leaveOwnersOn(date);
    if (!list.length) return '';
    return '<div class="plus-day-leave">' + list.map(function (sp) {
      return '<div class="plus-leave-row">' +
        '<span class="plus-leave-name">' + esc(sp.owner) + '</span>' +
        '<span class="plus-leave-range">' + esc(rangeText(sp, true, true)) + '</span>' +
        (sp.start === date ? '<span class="plus-leave-start">연차 시작</span>' : '') +
        '</div>';
    }).join('') + '</div>';
  }

  function calChipHTML(s) {
    return '<span class="plus-cal-chip ' + catClass(catsFor(s)) + '" title="' + esc(timeText(s) + ' ' + s.title) + '">' +
      (s.time ? '<em>' + esc(s.time) + '</em>' : '') + esc(s.title) + '</span>';
  }
  function renderSchedule() {
    var host = document.getElementById('plusSchedule');
    if (!host) return;
    loadDayStatus();
    var scheds = loadSchedules();
    var month = calMonth;
    var monthStart = month + '-01';
    var firstDow = parseDate(monthStart).getDay();
    var daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    var weeks = Math.ceil((firstDow + daysInMonth) / 7);
    var gridStart = addDays(monthStart, -firstDow);

    var byDate = {};
    scheds.forEach(function (s) { if (passFilter(s)) (byDate[s.date] = byDate[s.date] || []).push(s); });

    var cells = '';
    for (var w = 0; w < weeks; w++) {
      for (var d = 0; d < 7; d++) {
        var date = addDays(gridStart, w * 7 + d);
        var dow = parseDate(date).getDay();
        var dayNum = Number(date.slice(8, 10));
        var wk = dow === 0 ? ' is-sun' : (dow === 6 ? ' is-sat' : '');
        if (date.slice(0, 7) !== month) {
          cells += '<div class="plus-cal-cell is-out' + wk + '" aria-hidden="true"><span class="plus-cal-num">' + dayNum + '</span></div>';
          continue;
        }
        var items = (byDate[date] || []).slice().sort(byTime);
        var chips = items.slice(0, 2).map(calChipHTML).join('');
        var more = items.length > 2 ? '<span class="plus-cal-more">+' + (items.length - 2) + '</span>' : '';
        var st = dayStatusOf(date);
        var holi = holidayOf(date);
        var stCls = (st.leave ? ' is-leave' : '') + (holi ? ' is-holiday' : '');
        var leaveNames = st.leave ? leaveOwnersOn(date).map(function (sp) { return sp.owner; }).join(', ') : '';
        var stWord = st.leave ? ' · 연차 ' + (leaveNames || st.leaveN + '명') : '';
        var holiWord = holi ? ' · ' + holi : '';
        cells += '<button type="button" class="plus-cal-cell' + wk + (date === TODAY ? ' is-today' : '') + stCls + '" data-day="' + date + '"' +
          ' aria-label="' + esc(dateLabel(date) + holiWord + ' 일정 ' + items.length + '건' + stWord) + '">' +
          '<span class="plus-cal-num">' + dayNum + '</span>' +
          (holi ? '<span class="plus-cal-holi" title="' + esc(holi) + '">' + esc(holidayShort(holi)) + '</span>' : '') +
          dayMarkHTML(date, st) +
          (chips ? '<span class="plus-cal-chips">' + chips + more + '</span>' : '') +
          '</button>';
      }
    }

    var todayN = scheds.filter(function (s) { return s.date === TODAY; }).length;
    var tomorrowN = scheds.filter(function (s) { return s.date === addDays(TODAY, 1); }).length;
    var monthN = scheds.filter(function (s) { return s.date.slice(0, 7) === month; }).length;

    var top = '<div class="plus-cal-top">' +
      '<div class="plus-cal-month">' +
        '<button type="button" class="plus-cal-nav" data-calnav="-1" aria-label="이전 달"><i data-icon="chevron-left" aria-hidden="true"></i></button>' +
        '<h2>' + monthTitleHTML(month) + '</h2>' +
        '<button type="button" class="plus-cal-nav" data-calnav="1" aria-label="다음 달"><i data-icon="chevron-right" aria-hidden="true"></i></button>' +
        (month === TODAY.slice(0, 7) ? '<small>이번 달</small>' : '') +
      '</div><span class="plus-cal-spacer"></span>' +
      '<button type="button" class="btn plus-cal-todaybtn" id="plusCalToday">오늘</button>' +
      '<button type="button" class="btn primary" id="plusCalAdd"><i data-icon="plus" aria-hidden="true"></i>일정 추가</button>' +
    '</div>';

    var stats = '<div class="plus-cal-stats">' +
      '<span class="plus-cal-stat is-today"><b>' + todayN + '</b>오늘</span>' +
      '<span class="plus-cal-stat"><b>' + tomorrowN + '</b>내일</span>' +
      '<span class="plus-cal-stat"><b>' + monthN + '</b>' + Number(month.slice(5, 7)) + '월 일정</span>' +
    '</div>';

    var filter = '<div class="plus-head plus-cal-filter"><div class="plus-seg" id="plusSchedSeg">' +
      [['all', '전체'], ['alert', '알림']].concat(CATS.map(function (c) { return [c, c]; })).map(function (c) {
        return '<button type="button" data-calcat="' + esc(c[0]) + '" class="' + (schedFilter === c[0] ? 'active' : '') + '">' + esc(c[1]) + '</button>';
      }).join('') + '</div></div>';

    var tools = '<div class="plus-cal-tools">' +
      '<button class="btn" type="button" id="plusDemoD1">D-1 알림 미리보기</button>' +
      '<button class="btn" type="button" id="plusDemoDday">D-Day 알림 미리보기</button>' +
      '<a class="btn" href="https://mr-crm-hq8c.vercel.app/plan"><i data-icon="briefcase-business" aria-hidden="true"></i>CRM 방문 플랜</a>' +
      '<a class="btn" href="https://mr-team-erp.vercel.app/ops/calendar" target="_blank" rel="noopener"><i data-icon="calendar-days" aria-hidden="true"></i>MR 팀 포털</a>' +
      '<span class="helper">날짜 칸을 누르면 그 날 일정과 캘린더 추가·수정·삭제가 열립니다. D-1·당일 일정은 사이트를 열면 팝업으로도 뜹니다.</span>' +
    '</div>';

    var legend = '<div class="plus-cal-legend">' +
      '<span class="lg leave"><i></i>연차 · 누르면 연차자·기간</span>' +
      '<span class="lg holiday"><i></i>공휴일</span>' +
      '<span class="lg plain">날짜를 누르면 그 날 일정이 열립니다</span></div>';
    host.innerHTML = '<div class="plus-calcard">' + top + stats + filter +
      '<div class="plus-cal-dow"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>' +
      '<div class="plus-cal-body">' + cells + '</div>' + legend + tools + '</div>';
    hydrateIcons(host);

    host.querySelectorAll('[data-calnav]').forEach(function (b) {
      b.addEventListener('click', function () {
        calMonth = shiftMonth(calMonth, Number(b.dataset.calnav));
        renderSchedule();
      });
    });
    host.querySelector('#plusCalToday').addEventListener('click', function () {
      calMonth = TODAY.slice(0, 7);
      renderSchedule();
    });
    host.querySelector('#plusCalAdd').addEventListener('click', function () {
      openForm(null, calMonth === TODAY.slice(0, 7) ? TODAY : calMonth + '-01');
    });
    host.querySelectorAll('[data-calcat]').forEach(function (b) {
      b.addEventListener('click', function () { schedFilter = b.dataset.calcat; renderSchedule(); });
    });
    host.querySelectorAll('[data-day]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        var badge = e.target && e.target.closest ? e.target.closest('[data-leave]') : null;
        if (badge && b.contains(badge)) { openLeaveDay(b.dataset.day); return; }
        openDay(b.dataset.day);
      });
    });
    host.querySelector('#plusDemoD1').addEventListener('click', function () { openAlert('d1'); });
    host.querySelector('#plusDemoDday').addEventListener('click', function () { openAlert('dday'); });
  }

  function bindUsageGuide() {
    var open = document.getElementById('openUsageGuide');
    var dialog = document.getElementById('usageGuide');
    if (!open || !dialog) return;
    var buttons = dialog.querySelectorAll('[data-guide]');
    var caption = document.getElementById('usageGuideCaption');
    var figure = dialog.querySelector('.guide-figure');
    if (figure) figure.style.display = 'none';
    var topics = [
      '캡처 안내에서 이미지 열기 → 공유: 보고 이미지 미리보기와 공유 버튼',
      '금요일 또는 이번 주 마지막 평일 → 주간 보고 이미지: 주간현황 캡처 예시',
      '시작일·종료일 선택 → 연차 저장: 연차 시작일, 종료일과 저장 버튼',
      '담당자·시간 선택 → 알림 받기: 보고 알림 담당자와 시간 설정 예시'
    ];
    open.addEventListener('click', function () { if (dialog.showModal) dialog.showModal(); });
    buttons.forEach(function (b, i) {
      b.addEventListener('click', function () {
        buttons.forEach(function (x, k) { x.setAttribute('aria-pressed', String(k === i)); });
        if (caption) caption.textContent = topics[i];
      });
    });
  }

  /* ================= 월간현황: 이월관리와 맞춰 보는 달 ================= */
  /* v10: ‘이월 연동 1월·2월·3월’ 칩 줄은 없앴다. 월간현황의 < > 화살표·월 선택으로
     어느 달이든 넘길 수 있고, 이월관리 배정은 그 달 화면에 그대로 반영된다. */
  function paintMonthQuick() { /* 칩 없음 — 호출부 호환용 */ }
  function bindMonthQuick() { /* 칩 없음 */ }

  /* ================= 부트 ================= */
  /* 화면을 바꿀 때 담당자 선택이 바뀌어 있으면 다시 그린다 (헤더 드롭다운 하나로만 결정) */
  function wrapSetActiveView() {
    if (typeof window.setActiveView !== 'function' || window.setActiveView.__plusWrapped) return;
    var base = window.setActiveView;
    var wrapped = function (view) {
      var out = base.apply(this, arguments);
      if (view === 'insight' || view === 'analysis' || view === 'branch') renderAnalysis();
      if (view === 'schedule') renderSchedule();
      if (view === 'dashboard') paintMonthQuick();
      return out;
    };
    wrapped.__plusWrapped = true;
    window.setActiveView = wrapped;
  }
  /* ================= v5: 히어로 ‘보고 완료 n/6’ + 7인 상태 도트 =================
     분모는 연차자를 뺀 실제 보고 대상 인원(전체 − 연차)이다.
     예) 7명 중 연차 1명·완료 4명 → 보고 완료 4/6 · 연차 1. 전원 연차면 ‘전원 연차’. */
  function v5Period() {
    var b = document.querySelector('.period-switch [data-period][aria-pressed="true"]');
    return b ? b.dataset.period : 'day';
  }
  function v5PaintHero() {
    var host = document.getElementById('completionSummary');
    if (!host) return;
    var box = host.querySelector('.v5-hero-progress');
    if (v5Period() !== 'day') { if (box) box.remove(); return; }
    var names = (window.ownerNames && window.ownerNames.length ? window.ownerNames : OWNERS).slice();
    var map = {};
    try { if (typeof window.dailyStatusMap === 'function') map = window.dailyStatusMap() || {}; } catch (e) { map = {}; }
    var done = 0, leave = 0, dots = '';
    names.forEach(function (n) {
      var st = map[n] === 'done' ? 'done' : (map[n] === 'leave' ? 'leave' : 'missing');
      if (st === 'done') done++;
      if (st === 'leave') leave++;
      dots += '<i class="st-' + st + '" title="' + esc(n) + '"></i>';
    });
    var reportable = names.length - leave;
    var label;
    if (reportable > 0) {
      label = '보고 완료<b>' + done + '</b><i>/' + reportable + '</i>' +
        (leave ? ' <i>· 연차 ' + leave + '</i>' : '');
    } else if (names.length) {
      label = '전원 연차<i>· ' + leave + '명</i>';
    } else {
      label = '보고 완료<b>0</b><i>/0</i>';
    }
    var html = '<span class="v5-hp-label">' + label + '</span>' +
      '<span class="v5-dots" aria-hidden="true">' + dots + '</span>';
    if (!box) { box = document.createElement('div'); box.className = 'v5-hero-progress'; host.appendChild(box); }
    if (box.dataset.sig !== html) { box.innerHTML = html; box.dataset.sig = html; }
  }
  function v5Boot() {
    var cards = document.getElementById('todayOwnerCards');
    var summary = document.getElementById('completionSummary');
    var timer = null;
    var kick = function () { clearTimeout(timer); timer = setTimeout(v5PaintHero, 40); };
    if (cards) new MutationObserver(kick).observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    if (summary) new MutationObserver(function () { if (!summary.querySelector('.v5-hero-progress')) kick(); })
      .observe(summary, { childList: true });
    document.querySelectorAll('.period-switch [data-period]').forEach(function (b) {
      b.addEventListener('click', function () { setTimeout(v5PaintHero, 60); });
    });
    v5PaintHero();
  }

  /* ================= 수정창: 보고일자 · 담당자 · 거래처 CRM 연동 =================
     수정창 안에 날짜 칸은 두지 않는다(2026-12-15 사용자 요청). 오른쪽 위에 이미 있는
     ‘이름 · 날짜’ 선택기(#owner, #workspaceReportDate)만 쓴다.
       · 날짜를 고르면 → 원본이 #date(저장에 쓰는 보고일자)를 바꾸고,
         여기서 ‘보고 수정 중’ 줄(editingTarget.date)을 따라 바꾼다.
       · 담당자를 바꾸면 → 원본이 clearClientCode() 로 거래처 연결(코드·지점)을 지워
         버리므로, 수정 중에는 지우기 직전 값을 붙잡아 그대로 되돌린다.
       · 거래처는 언제나 CRM 목록과 이어진 상태로 둔다 — 카드에서 열면 CRM에서
         코드·지점을 찾아 붙이고, 한 이름에 지점이 여럿이면 그 자리에서 고르게 한다. */
  var crmLinkSig = '';
  var crmLinkSeq = 0;
  var crmLinkTimer = null;

  function isEditingNow() {
    return document.body.classList.contains('crm-is-editing') && Boolean(window.editingId);
  }
  function editHintLine() {
    var el = document.getElementById('workspaceEditTarget');
    var t = window.editingTarget;
    if (!el || !t) return;
    el.textContent = [t.client, t.owner, t.date].join(' · ');
  }
  function reportDateValue() {
    var input = document.getElementById('date');
    var v = input ? String(input.dataset.date || '') : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
  }
  /* 위쪽 날짜 선택기·달력으로 #date 가 바뀌면 ‘보고 수정 중’ 줄도 새 날짜로 */
  function syncEditDate() {
    var v = reportDateValue();
    var t = window.editingTarget;
    if (!v || !t || t.date === v) return;
    t.date = v;
    editHintLine();
  }
  function initEditDateSync() {
    var hidden = document.getElementById('date');
    if (!hidden || hidden.dataset.plusDateSync) return;
    hidden.dataset.plusDateSync = '1';
    new MutationObserver(syncEditDate)
      .observe(hidden, { attributes: true, attributeFilter: ['data-date', 'value'] });
    syncEditDate();
  }

  function clientValues() {
    var c = document.getElementById('client');
    var client = c ? String(c.value || '').trim() : '';
    if (!client) return null;
    var cc = document.getElementById('clientCode'), br = document.getElementById('branchName');
    return {
      client: client,
      code: cc ? String(cc.value || '') : '',
      branch: br ? String(br.value || '') : ''
    };
  }
  function restoreClientLink(link) {
    if (!link) return;
    var cc = document.getElementById('clientCode'), br = document.getElementById('branchName');
    if (cc) cc.value = link.code;
    if (br) br.value = link.branch;
    if (typeof window.rememberEditedClientMatch === 'function') {
      window.rememberEditedClientMatch({ client: link.client, clientCode: link.code, branchName: link.branch });
    }
  }
  /* 원본 clearClientCode() 는 담당자를 바꿀 때마다 거래처 코드·지점까지 지운다.
     수정 중인 보고는 거래처가 그대로이므로, 지우기 직전 값을 붙잡아 되돌린다. */
  function wrapClearClientCode() {
    var base = window.clearClientCode;
    if (typeof base !== 'function' || base.__plusKeepLink) return;
    var wrapped = function () {
      var keep = isEditingNow() ? clientValues() : null;
      var out = base.apply(this, arguments);
      if (keep) restoreClientLink(keep);
      return out;
    };
    wrapped.__plusKeepLink = true;
    window.clearClientCode = wrapped;
  }
  function initEditOwnerSync() {
    var sel = document.getElementById('owner');
    if (!sel || sel.dataset.plusOwnerSync) return;
    sel.dataset.plusOwnerSync = '1';
    sel.addEventListener('change', function () {
      var after = function () {
        if (!isEditingNow()) return;
        if (window.editingTarget) { window.editingTarget.owner = String(sel.value || ''); editHintLine(); }
        restoreClientLink(clientValues());        // 담당자를 바꿔도 거래처 연결은 그대로
        if (typeof window.hideAllClientSuggestions === 'function') window.hideAllClientSuggestions();
        renderCrmLink();
      };
      setTimeout(after, 0);
      setTimeout(after, 260);   // 원본 핸들러(clearClientCode → render)가 끝난 뒤 한 번 더
    });
  }

  /* ---------- 거래처 CRM 연동 줄 ---------- */
  function crmLinkEl() {
    var box = document.getElementById('plusCrmLink');
    if (box) return box;
    var client = document.getElementById('client');
    if (!client) return null;
    var field = client.closest ? client.closest('label') : client.parentElement;
    if (!field || !field.parentNode) return null;
    box = document.createElement('div');
    box.className = 'plus-crm-link';
    box.id = 'plusCrmLink';
    box.hidden = true;
    ['pcl-cap', 'pcl-txt', 'pcl-opts'].forEach(function (cls) {
      var span = document.createElement('span');
      span.className = cls;
      box.appendChild(span);
    });
    field.parentNode.insertBefore(box, field.nextSibling);
    return box;
  }
  function paintCrmLink(state, cap, text, buttons) {
    var box = crmLinkEl();
    if (!box) return;
    box.hidden = false;
    box.dataset.state = state;
    box.querySelector('.pcl-cap').textContent = cap;
    box.querySelector('.pcl-txt').textContent = text || '';
    var opts = box.querySelector('.pcl-opts');
    opts.textContent = '';
    (buttons || []).forEach(function (item) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pcl-opt';
      btn.textContent = item.label;
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        item.onPick();
      });
      opts.appendChild(btn);
    });
  }
  function openCrmPicker(client) {
    if (typeof window.openManualClientModal === 'function') window.openManualClientModal(client, false, false);
  }
  function applyCrmLink(item) {
    if (!item || typeof window.applyClientMatch !== 'function') return;
    window.applyClientMatch(item);        // 이름·코드·지점을 CRM 값으로 (원본 선택 경로 그대로)
    renderCrmLink();
  }
  function crmLinkChoices(matches, client) {
    var shown = matches.slice(0, 4);
    var buttons = shown.map(function (item) {
      return {
        label: [item.branch || '지점 없음', item.code].filter(Boolean).join(' · '),
        onPick: function () { applyCrmLink(item); }
      };
    });
    if (matches.length > shown.length) {
      buttons.push({ label: '전체 ' + matches.length + '곳', onPick: function () { openCrmPicker(client); } });
    }
    paintCrmLink('pick', '지점 선택', 'CRM ' + matches.length + '곳 중 선택', buttons);
  }
  function searchCrmLink(link, sig) {
    var seq = ++crmLinkSeq;
    paintCrmLink('search', 'CRM', '거래처를 찾는 중…', []);
    var load = typeof window.loadClientDirectory === 'function' ? window.loadClientDirectory() : null;
    Promise.resolve(load).then(function (dir) {
      if (seq !== crmLinkSeq || crmLinkSig !== sig) return;
      var list = Array.isArray(dir) ? dir : [];
      var matches = list.filter(function (item) {
        return typeof window.reportClientLooksLikeDirectoryItem === 'function' &&
          window.reportClientLooksLikeDirectoryItem(link.client, item);
      });
      if (!matches.length) {
        paintCrmLink('none', 'CRM 미등록', '같은 이름이 없어요', [
          { label: 'CRM에서 찾기', onPick: function () { openCrmPicker(link.client); } }
        ]);
        return;
      }
      if (matches.length === 1) { applyCrmLink(matches[0]); return; }
      var same = matches.filter(function (item) {
        return typeof window.branchLooksSame === 'function' && window.branchLooksSame(item.branch, link.branch);
      });
      if (same.length === 1) { applyCrmLink(same[0]); return; }
      crmLinkChoices(matches, link.client);
    }).catch(function () {
      if (seq !== crmLinkSeq || crmLinkSig !== sig) return;
      paintCrmLink('none', 'CRM', 'CRM 목록을 불러오지 못했어요', [
        { label: 'CRM에서 찾기', onPick: function () { openCrmPicker(link.client); } }
      ]);
    });
  }
  function renderCrmLink() {
    var box = crmLinkEl();
    if (!box) return;
    var link = clientValues();
    if (!isEditingNow() || !link) {
      box.hidden = true;
      crmLinkSig = '';
      return;
    }
    var sig = [link.client, link.code, link.branch].join('|');
    if (sig === crmLinkSig) return;
    crmLinkSig = sig;
    if (link.code) {
      paintCrmLink('linked', 'CRM 연동', [link.code, link.branch].filter(Boolean).join(' · '), []);
      return;
    }
    searchCrmLink(link, sig);
  }
  function scheduleCrmLink() {
    clearTimeout(crmLinkTimer);
    crmLinkTimer = setTimeout(function () { crmLinkSig = ''; renderCrmLink(); }, 260);
  }
  function wrapApplyClientMatch() {
    var base = window.applyClientMatch;
    if (typeof base !== 'function' || base.__plusLinkPaint) return;
    var wrapped = function () {
      var out = base.apply(this, arguments);
      crmLinkSig = '';
      renderCrmLink();
      return out;
    };
    wrapped.__plusLinkPaint = true;
    window.applyClientMatch = wrapped;
  }
  /* 카드에서 다른 보고를 다시 열면 클래스 변화가 없어도 거래처가 바뀌다 —
     startEdit 뒤 한 번씩 다시 그려 패널이 앞 보고를 보여 주지 않게 한다. */
  function wrapStartEdit() {
    var base = window.startEdit;
    if (typeof base !== 'function' || base.__plusLinkPaint) return;
    var wrapped = function () {
      var out = base.apply(this, arguments);
      var paint = function () { crmLinkSig = ''; renderCrmLink(); };
      setTimeout(paint, 0);
      setTimeout(paint, 220);
      return out;
    };
    wrapped.__plusLinkPaint = true;
    window.startEdit = wrapped;
  }
  function initEditSync() {
    initEditDateSync();
    wrapClearClientCode();
    wrapApplyClientMatch();
    wrapStartEdit();
    initEditOwnerSync();
    var client = document.getElementById('client');
    if (client && !client.dataset.plusLinkWatch) {
      client.dataset.plusLinkWatch = '1';
      client.addEventListener('input', scheduleCrmLink);
      client.addEventListener('change', scheduleCrmLink);
    }
    new MutationObserver(function () {
      if (isEditingNow()) renderCrmLink();
      else { var box = document.getElementById('plusCrmLink'); if (box) box.hidden = true; crmLinkSig = ''; }
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  /* ================= 알림 설정 (이 기기) =================
     이 설정은 **일일보고 미완료 푸시·진동 알림**이다 — 지정한 시각에 아직
     ‘내 보고 완료’를 누르지 않은 사람에게 폰으로 알림을 보내는 기능.
     캘린더 일정(D-1·당일) 배너와는 아무 관계가 없으므로, 이 토글을 꺼도
     일정 배너·자동 팝업은 그대로 뜬다.

     미니앱에는 원본 사이트의 푸시 서버(/api/notifications)와 서비스워커(sw.js)가
     없어서 실제 발송은 실제 사이트가 맡는다. 여기서는 같은 창
     (#notificationsOverlay)에서 켜기/끄기 · 담당자 · 시간을 이 기기에 저장한다. */
  var NOTIFY_KEY = 'plus.notify.v1';
  function notifyPref() {
    var pref = { on: true, owner: '', time: '18:00' };
    try {
      var v = JSON.parse(localStorage.getItem(NOTIFY_KEY) || 'null');
      if (v && typeof v === 'object') {
        pref.on = v.on !== false;
        pref.owner = String(v.owner || '');
        if (/^\d{2}:\d{2}$/.test(v.time || '')) pref.time = v.time;
      }
    } catch (e) {}
    return pref;
  }
  function saveNotifyPref(pref) {
    try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(pref)); } catch (e) {}
  }
  function notifyOn() { return notifyPref().on !== false; }
  function notifyEl(id) { return document.getElementById(id); }
  function notifyStatus(text, error) {
    var el = notifyEl('notificationStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', Boolean(error));
  }
  function fillNotifyOwners(sel, value) {
    if (!sel) return;
    if (sel.options.length <= 1) {
      var names = (window.ownerNames && window.ownerNames.length ? window.ownerNames : OWNERS).slice();
      names.forEach(function (n) {
        var o = document.createElement('option');
        o.value = n; o.textContent = n;
        sel.appendChild(o);
      });
    }
    if (value) sel.value = value;
  }
  function ensureNotifyToggle() {
    var body = document.querySelector('#notificationsOverlay .test-tools-body');
    if (!body || document.getElementById('plusNotifyOn')) return;
    var lab = document.createElement('label');
    lab.className = 'plus-check plus-notify-toggle';
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'plusNotifyOn';
    var span = document.createElement('span');
    span.textContent = '미완료 시 푸시·진동 알림 받기';
    lab.appendChild(cb); lab.appendChild(span);
    body.insertBefore(lab, body.firstChild);
    cb.addEventListener('change', function () {
      var pref = notifyPref();
      pref.on = cb.checked;
      saveNotifyPref(pref);
      paintNotifyPanel();                  // 일정 배너(renderAlertBar)는 건드리지 않는다
    });
  }
  /* 창 안에 안내·저장 상태·미리보기 한 칸을 만든다(마크업은 원본 창 그대로 두고 덧붙임) */
  function ensureNotifyExtras() {
    var body = document.querySelector('#notificationsOverlay .test-tools-body');
    if (!body) return;
    if (!document.getElementById('plusNotifyLead')) {
      var lead = document.createElement('p');
      lead.className = 'plus-notify-lead';
      lead.id = 'plusNotifyLead';
      lead.textContent = '담당자 · 알림 시간을 고르면, 그 시각에 아직 일일보고를 완료하지 않았을 때 푸시·진동으로 알려 줍니다.';
      body.insertBefore(lead, body.firstChild);
    }
    if (!document.getElementById('plusNotifyState')) {
      var state = document.createElement('p');
      state.className = 'plus-notify-state';
      state.id = 'plusNotifyState';
      var details = body.querySelector('.notification-details');
      if (details && details.nextSibling) body.insertBefore(state, details.nextSibling);
      else body.appendChild(state);
    }
    if (!document.getElementById('plusNotifySample')) {
      var sample = document.createElement('div');
      sample.className = 'plus-notify-sample';
      sample.id = 'plusNotifySample';
      sample.hidden = true;
      var st = document.getElementById('notificationStatus');
      if (st && st.parentNode === body) body.insertBefore(sample, st);
      else body.appendChild(sample);
    }
    if (!document.getElementById('plusNotifyNote')) {
      var note = document.createElement('p');
      note.className = 'plus-notify-note';
      note.id = 'plusNotifyNote';
      note.textContent = '실제 푸시·진동은 사이트에 올린 뒤 이 기기 알림으로 울립니다.';
      body.appendChild(note);
    }
  }
  function paintNotifyPanel() {
    var pref = notifyPref();
    var cb = document.getElementById('plusNotifyOn');
    if (cb) cb.checked = pref.on !== false;
    var sel = notifyEl('notificationOwner');
    var time = notifyEl('notificationTime');
    if (sel) fillNotifyOwners(sel, pref.owner || (document.getElementById('owner') || {}).value || '');
    if (time && pref.time) time.value = pref.time;
    var save = notifyEl('notificationEnable');
    if (save) {
      save.textContent = pref.owner ? '알림 설정 저장' : '알림 받기';
      save.disabled = false;
    }
    var test = notifyEl('notificationTest');
    if (test) { test.textContent = '미리보기'; test.disabled = !pref.on; }
    var off = notifyEl('notificationDisable');
    if (off) { off.textContent = '알림 끄기'; off.disabled = pref.on === false && !pref.owner; }
    var state = document.getElementById('plusNotifyState');
    if (state) {
      state.textContent = !pref.on
        ? '알림 꺼짐'
        : (pref.owner
          ? pref.owner + ' · ' + pref.time + ' · 이 기기에 저장됨'
          : '아직 담당자를 고르지 않았습니다');
      state.classList.toggle('off', !pref.on);
    }
    notifyStatus(
      pref.on
        ? (pref.owner ? pref.owner + '님 · ' + pref.time + '에 보고 미완료면 알려 드립니다.' : '담당자를 고르고 저장을 누르면 이 기기에 저장됩니다.')
        : '알림이 꺼져 있습니다. 위 스위치를 켜면 지정한 시각에 미완료 알림을 보냅니다.'
    );
  }
  function openNotifyPanel() {
    var ov = document.getElementById('notificationsOverlay');
    if (!ov) return;
    ensureNotifyExtras();
    ensureNotifyToggle();
    ov.hidden = false;
    document.body.style.overflow = 'hidden';
    paintNotifyPanel();
    var closeBtn = ov.querySelector('[data-tools-close]');
    if (closeBtn) try { closeBtn.focus(); } catch (e) {}
  }
  function closeNotifyPanel() {
    var ov = document.getElementById('notificationsOverlay');
    if (!ov) return;
    ov.hidden = true;
    document.body.style.overflow = '';
  }
  function saveNotifyFromPanel() {
    var sel = notifyEl('notificationOwner');
    var time = notifyEl('notificationTime');
    var owner = sel ? String(sel.value || '').trim() : '';
    if (!owner) { notifyStatus('담당자를 먼저 골라 주세요.', true); if (sel) sel.focus(); return; }
    var t = time && time.value ? time.value : '18:00';
    saveNotifyPref({ on: true, owner: owner, time: t });
    paintNotifyPanel();
    notifyStatus(owner + '님 · ' + t + ' 알림 설정을 이 기기에 저장했습니다.');
  }
  /* ‘미리보기’는 캘린더 일정 팝업이 아니라, 그 시각에 울릴 미완료 알림 한 장을 보여 준다 */
  function testNotifyPreview() {
    var pref = notifyPref();
    if (pref.on === false) { notifyStatus('알림이 꺼져 있습니다. 먼저 알림을 켜 주세요.', true); return; }
    var sample = document.getElementById('plusNotifySample');
    if (!sample) return;
    if (!sample.hidden) { sample.hidden = true; return; }
    var who = pref.owner || '이승엽';
    sample.innerHTML = '<span class="pn-time">' + esc(pref.time) + '</span>' +
      '<span class="pn-body"><b>일일보고 미완료</b>' + esc(who) + '님, 오늘 보고를 아직 완료하지 않았어요.</span>';
    sample.hidden = false;
    notifyStatus('이렇게 알림이 울립니다 · ' + esc(who) + ' · ' + esc(pref.time));
  }
  function disableNotify() {
    var pref = notifyPref();
    pref.on = false;
    saveNotifyPref(pref);
    paintNotifyPanel();
  }
  function initNotifySettings() {
    /* 실서버에서는 원본 사이트의 푸시 알림 설정(site-tools.js · /api/notifications)을
       그대로 쓴다. 여기서 가로채면 실제 알림이 걸리지 않는다. */
    if (LIVE) return;
    var btn = document.getElementById('menuNotificationsBtn');
    if (btn && !btn.dataset.plusNotifyBound) {
      btn.dataset.plusNotifyBound = '1';
      btn.addEventListener('click', function (ev) {
        ev.preventDefault();
        if (window.closeAdminMenu) window.closeAdminMenu();
        openNotifyPanel();
      });
      if (btn.closest('.admin-menu')) btn.addEventListener('click', function () { if (window.closeAdminMenu) window.closeAdminMenu(); });
    }
    var ov = document.getElementById('notificationsOverlay');
    if (ov && !ov.dataset.plusNotifyBound) {
      ov.dataset.plusNotifyBound = '1';
      ensureNotifyExtras();
      ov.addEventListener('click', function (ev) {
        if (ev.target === ov) closeNotifyPanel();
        var closeBtn = ev.target.closest ? ev.target.closest('[data-tools-close]') : null;
        if (closeBtn) closeNotifyPanel();
      });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !ov.hidden) { ev.preventDefault(); closeNotifyPanel(); }
      });
      ensureNotifyToggle();
      var cb = document.getElementById('plusNotifyOn');
      var sel = notifyEl('notificationOwner');
      var time = notifyEl('notificationTime');
      if (sel) sel.addEventListener('change', function () {
        var pref = notifyPref(); pref.owner = sel.value; saveNotifyPref(pref); paintNotifyPanel();
      });
      if (time) time.addEventListener('change', function () {
        var pref = notifyPref(); if (/^\d{2}:\d{2}$/.test(time.value || '')) pref.time = time.value; saveNotifyPref(pref); paintNotifyPanel();
      });
      var save = notifyEl('notificationEnable');
      if (save) save.addEventListener('click', saveNotifyFromPanel);
      var test = notifyEl('notificationTest');
      if (test) test.addEventListener('click', testNotifyPreview);
      var off = notifyEl('notificationDisable');
      if (off) off.addEventListener('click', disableNotify);
    }
  }

  function boot() {
    if (window.viewNames) {
      ['analysis', 'branch', 'schedule', 'insight'].forEach(function (v) {
        if (window.viewNames.indexOf(v) < 0) window.viewNames.push(v);
      });
    }
    var ownerSel = document.getElementById('owner');
    if (ownerSel) {
      ownerSel.addEventListener('change', function () { renderAnalysis(); });
    }
    var calMenuBtn = document.getElementById('menuCalendarBtn');
    if (calMenuBtn) {
      calMenuBtn.addEventListener('click', function () {
        if (window.closeAdminMenu) window.closeAdminMenu();
        if (window.setActiveView) window.setActiveView('schedule', true);
        renderSchedule();
        renderAlertBar();
      });
    }
    /* 상단 헤더의 '📅 캘린더' 버튼 — ≡ 메뉴의 캘린더와 같은 화면을 연다(항상 보이는 1번안) */
    var headerCalBtn = document.getElementById('headerCalendarBtn');
    if (headerCalBtn) {
      headerCalBtn.addEventListener('click', function () {
        if (window.closeAdminMenu) window.closeAdminMenu();
        if (window.setActiveView) window.setActiveView('schedule', true);
        renderSchedule();
        renderAlertBar();
      });
    }
    bindAlertStrip();
    var newReportBtn = document.getElementById('menuNewReportBtn');
    if (newReportBtn) {
      newReportBtn.addEventListener('click', function () {
        if (window.closeAdminMenu) window.closeAdminMenu();
        if (window.setActiveView) window.setActiveView('form', true);
      });
    }
    initNotifySettings();
    initEditSync();
    renderAnalysis();
    renderSchedule();
    renderAlertBar();
    v5Boot();
    ranksBoot();
    bindMonthQuick();
    bindUsageGuide();
    hydrateIcons(document);
    wrapSetActiveView();
    maybeAutoAlert();
    var scheduleTab = document.querySelector('[data-view="schedule"]');
    if (scheduleTab) {
      scheduleTab.addEventListener('click', function () { renderSchedule(); });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 0); });
  else setTimeout(boot, 0);

  function reloadData() {
    applySource();
    renderAnalysis();
    renderSchedule();
    renderAlertBar();
    paintRanks();
  }
  window.PLUS = { renderAnalysis: renderAnalysis, renderSchedule: renderSchedule, openAlert: openAlert, openDay: openDay, openForm: openForm, paintRanks: paintRanks, reloadData: reloadData };
})();
