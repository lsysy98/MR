/* ============================================================
   실적·분석 — ✨ 이수 디자인 (통계 수거 월 기준 · 담당자 1명 본인 지점 전용)
   - 월: selectedYear / selectedMonth (moveMonth · month picker 연동)
   - 담당자: 헤더 담당자 선택(#owner) / localStorage.ownerName / 기본 이승엽
   - 데이터: monthlyItems() — collectionYearOf / collectionMonthOf
             (이월관리에서 ‘이대로 적용’한 수거월 이동도 그대로 반영)
   - 배정 지점: analyticsOwnerBranches · 본부: branchHeadquarters
   - 화면: 오렌지 히어로 총액 + 신규/증대 비율 바 · 본부 링 카드 ·
           지점별 미니 가로 바 리스트 · 지점 탭 → 거래처 드릴다운
   ============================================================ */
var performanceOwner = '';
var performanceHqFilter = '';
var performanceOpenBranch = '';
var performanceMonth = '';

var AN_LIMIT = 1700000;                       /* 2027-01 수거분부터 기본 월 한도 170만원 */
var AN_LIMITS = { '성진욱': 700000 };         /* 담당자별 예외: 성진욱 70만원 (rollover.js 와 동일) */
var AN_HQ_PALETTE = [
  { c: '#EA580C', deep: '#C2410C', bg: '#FFF7ED' },
  { c: '#0D9488', deep: '#0F766E', bg: '#F0FDFA' },
  { c: '#7C3AED', deep: '#6D28D9', bg: '#F5F3FF' },
  { c: '#0284C7', deep: '#0369A1', bg: '#F0F9FF' }
];
var AN_HQ_NONE = { c: '#78716C', deep: '#57534E', bg: '#F5F5F4' };

function anPad2(n) { return (n < 10 ? '0' : '') + n; }
function anEsc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}
function anManNum(v) {
  var n = Number(v) || 0;
  if (!n) return '0';
  if (Math.abs(n) >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억';
  if (Math.abs(n) >= 10000) return Math.round(n / 10000).toLocaleString('ko-KR') + '만';
  return n.toLocaleString('ko-KR');
}
function anAmt(v) {
  var n = Number(v) || 0;
  return n ? anManNum(n) : '0원';
}
function anManWon(v) {
  var n = Number(v) || 0;
  if (!n) return '0원';
  if (Math.abs(n) >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억원';
  if (Math.abs(n) >= 10000) return Math.round(n / 10000).toLocaleString('ko-KR') + '만원';
  return n.toLocaleString('ko-KR') + '원';
}
function anShortHq(hq) {
  if (!hq || hq === '본부 미지정') return '본부 미지정';
  return String(hq).replace('영업본부', '').replace('본부', '').trim() || '본부 미지정';
}
function anBranchName(item) {
  return String(item && item.branchName || '').trim().replace(/\s+/g, '') || '지점 미지정';
}
function anMonthKey() { return selectedYear + '-' + anPad2(selectedMonth); }
function anMonthChip(key) { return String(key).slice(0, 4) + '.' + String(key).slice(5, 7); }
function anShortDate(value) {
  var parts = String(value || '').split('-');
  if (parts.length < 3) return String(value || '');
  return Number(parts[1]) + '/' + Number(parts[2]);
}
function anEmptySum() {
  return { total: { amount: 0, count: 0 }, new: { amount: 0, count: 0 }, growth: { amount: 0, count: 0 } };
}
function anAddSum(dst, src) {
  ['total', 'new', 'growth'].forEach(function (key) {
    dst[key].amount += src[key].amount;
    dst[key].count += src[key].count;
  });
  return dst;
}

/* ---------- 담당자 1명 결정 ---------- */
function anValidOwner(name) { return ownerNames.indexOf(name) >= 0; }
function anResolveOwner() {
  var header = document.getElementById('owner');
  var value = header && header.value ? String(header.value).trim() : '';
  if (anValidOwner(value)) return value;
  var saved = '';
  try { saved = localStorage.getItem('ownerName') || ''; } catch (e) { saved = ''; }
  if (anValidOwner(saved)) return saved;
  if (anValidOwner('이승엽')) return '이승엽';
  return ownerNames[0] || '';
}

/* ---------- 모델: 선택 담당자 1명의 배정 지점 + 이 달 수거 보고 ---------- */
function anBuildModel(owner, items) {
  var assigned = (typeof analyticsOwnerBranches !== 'undefined' && analyticsOwnerBranches[owner])
    ? analyticsOwnerBranches[owner].slice()
    : [];
  var branchNames = assigned.slice();
  items.forEach(function (item) {
    var name = anBranchName(item);
    if (branchNames.indexOf(name) < 0) branchNames.push(name);
  });

  var hqMap = (typeof branchHeadquarters !== 'undefined' && branchHeadquarters) ? branchHeadquarters : {};
  var bmap = {};
  branchNames.forEach(function (name) {
    bmap[name] = { name: name, hq: hqMap[name] || '본부 미지정', summary: anEmptySum(), items: [] };
  });
  items.forEach(function (item) {
    var branch = bmap[anBranchName(item)];
    if (!branch) return;
    branch.items.push(item);
    var amount = Number(item.amount) || 0;
    branch.summary.total.amount += amount;
    branch.summary.total.count += 1;
    var key = item.type === '신규' ? 'new' : 'growth';
    branch.summary[key].amount += amount;
    branch.summary[key].count += 1;
  });

  var hqOrder = [];
  branchNames.forEach(function (name) {
    var hq = bmap[name].hq;
    if (hqOrder.indexOf(hq) < 0) hqOrder.push(hq);
  });
  if (hqOrder.indexOf('본부 미지정') >= 0) {
    hqOrder = hqOrder.filter(function (hq) { return hq !== '본부 미지정'; });
    hqOrder.push('본부 미지정');
  }
  var palette = {};
  var pi = 0;
  hqOrder.forEach(function (hq) {
    palette[hq] = hq === '본부 미지정' ? AN_HQ_NONE : AN_HQ_PALETTE[pi++ % AN_HQ_PALETTE.length];
  });

  var groups = hqOrder.map(function (hq) {
    return { hq: hq, branches: [], summary: anEmptySum(), zeroCount: 0 };
  });
  var gmap = {};
  groups.forEach(function (group) { gmap[group.hq] = group; });
  branchNames.forEach(function (name) {
    var branch = bmap[name];
    var group = gmap[branch.hq];
    group.branches.push(branch);
    anAddSum(group.summary, branch.summary);
    if (branch.summary.total.amount <= 0) group.zeroCount += 1;
  });

  var summary = anEmptySum();
  groups.forEach(function (group) { anAddSum(summary, group.summary); });

  var orderIdx = {};
  branchNames.forEach(function (name, index) { orderIdx[name] = index; });

  return {
    owner: owner,
    summary: summary,
    groups: groups,
    branches: branchNames.map(function (name) { return bmap[name]; }),
    orderIdx: orderIdx,
    palette: palette
  };
}

/* ---------- 드릴다운: 거래처 칩 카드 ---------- */
function anSortedItems(items) {
  return items.slice().sort(function (a, b) {
    if (a.date !== b.date) return String(a.date) < String(b.date) ? 1 : -1;
    var aa = Number(a.amount) || 0;
    var bb = Number(b.amount) || 0;
    if (aa !== bb) return bb - aa;
    return String(a.client || '').localeCompare(String(b.client || ''), 'ko');
  });
}
function anDrillHTML(branch, month) {
  var items = anSortedItems(branch.items);
  var summary = branch.summary;
  var html = '<div class="an-drill">' +
    '<div class="an-dhead"><b>' + anEsc(branch.name) + ' 거래처</b>' +
    '<span>' + summary.total.count + '건 · ' + anAmt(summary.total.amount) + '</span>' +
    '<em>' + anEsc(month) + ' 수거</em></div>';
  if (!items.length) {
    return html + '<div class="an-dempty">' + anEsc(month) + ' 수거로 잡힌 거래처가 없어요</div></div>';
  }
  html += '<ul class="an-cards">' + items.map(function (item) {
    var isNew = item.type === '신규';
    var tone = isNew ? 'is-new' : 'is-growth';
    var product = (typeof productShortLabel === 'function') ? productShortLabel(item.product) : String(item.product || '');
    return '<li class="an-cchip ' + tone + '" data-report-id="' + anEsc(item.id || '') + '">' +
      '<span class="an-cbadge">' + anEsc(item.type || (isNew ? '신규' : '매출증대')) + '</span>' +
      '<span class="an-cmain"><b>' + anEsc(item.client || '거래처명 미지정') + '</b>' +
      '<small><time datetime="' + anEsc(item.date || '') + '" title="보고일 ' + anEsc(item.date || '') + '">' + anEsc(anShortDate(item.date)) + ' 보고</time> · ' +
        anEsc(product || '품목 미지정') +
        (item.prescriptionDone ? ' · <em class="an-cdone" title="CRM 처방 통계 입력 완료">통계완료</em>' : '') +
      '</small></span>' +
      '<b class="an-camt">' + won(Number(item.amount) || 0) + '</b>' +
    '</li>';
  }).join('') + '</ul></div>';
  return html;
}

/* ---------- 지점 미니 가로 바 카드 ---------- */
function anBranchHTML(branch, maxAmt, palette, month) {
  var col = palette[branch.hq] || AN_HQ_NONE;
  var total = branch.summary.total;
  var fresh = branch.summary.new;
  var growth = branch.summary.growth;
  var zero = total.amount <= 0;
  var open = performanceOpenBranch === branch.name;
  var width = (!zero && maxAmt > 0) ? Math.max(2, Math.round(total.amount / maxAmt * 100)) : 0;
  var segs = '';
  if (fresh.amount > 0) segs += '<i class="new" style="flex:' + fresh.amount + ' 1 0"></i>';
  if (growth.amount > 0) segs += '<i class="growth" style="flex:' + growth.amount + ' 1 0"></i>';
  var right = zero
    ? '<em class="an-zerochip">0원</em>'
    : '<b>' + anAmt(total.amount) + '</b><small>' + total.count + '건</small>';
  var bar = zero
    ? '<span class="an-track is-empty" aria-hidden="true"></span>'
    : '<span class="an-track" aria-hidden="true"><span class="an-fill" style="width:' + width + '%">' + segs + '</span></span>';
  var aria = branch.name + ' 전체 ' + anAmt(total.amount) + ' ' + total.count + '건, 신규 ' + anAmt(fresh.amount) + ' ' + fresh.count +
    '건, 증대 ' + anAmt(growth.amount) + ' ' + growth.count + '건' + (zero ? ' 0원' : '') + ' — 누르면 거래처 보기';
  return '<article class="an-bwrap' + (open ? ' is-open' : '') + (zero ? ' is-zero' : '') + '">' +
    '<button type="button" class="an-bcard" data-an-action="branch" data-branch="' + anEsc(branch.name) + '" data-an-fk="branch:' + anEsc(branch.name) + '" aria-expanded="' + open + '" aria-label="' + anEsc(aria) + '">' +
      '<span class="an-btop">' +
        '<span class="an-bname"><i class="an-hqdot" style="background:' + col.c + '" aria-hidden="true"></i><b>' + anEsc(branch.name) + '</b></span>' +
        '<span class="an-bval">' + right + '<i class="an-chev" aria-hidden="true">' + (open ? '▴' : '▾') + '</i></span>' +
      '</span>' +
      bar +
    '</button>' +
    (open ? anDrillHTML(branch, month) : '') +
  '</article>';
}

/* ---------- 본부 링 카드 ---------- */
function anHqHTML(model) {
  var total = model.summary.total.amount;
  var circumference = 2 * Math.PI * 18;
  return '<div class="an-hqs">' + model.groups.map(function (group) {
    var col = model.palette[group.hq] || AN_HQ_NONE;
    var share = total > 0 ? Math.round(group.summary.total.amount / total * 100) : 0;
    var dash = (share / 100 * circumference).toFixed(1);
    var on = performanceHqFilter === group.hq;
    var zero = group.zeroCount;
    var aria = anShortHq(group.hq) + ' ' + anAmt(group.summary.total.amount) + ' ' + share + '%' +
      (zero ? ' 0원 ' + zero + '곳' : '') + ' — 누르면 이 본부만 보기';
    return '<button type="button" class="an-hq" data-an-action="hq" data-hq="' + anEsc(group.hq) + '" data-an-fk="hq:' + anEsc(group.hq) + '" aria-pressed="' + on + '" style="--an-hqc:' + col.c + ';--an-hqd:' + col.deep + ';--an-hqb:' + col.bg + '" aria-label="' + anEsc(aria) + '">' +
      '<span class="an-ring"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="bg" cx="22" cy="22" r="18"></circle>' +
        (share > 0 ? '<circle class="fg" cx="22" cy="22" r="18" stroke-dasharray="' + dash + ' ' + circumference.toFixed(1) + '"></circle>' : '') +
      '</svg><b>' + share + '%</b></span>' +
      '<span class="an-hqinfo">' +
        '<b class="an-hqname">' + anEsc(anShortHq(group.hq)) + '</b>' +
        '<span class="an-hqamt">' + anAmt(group.summary.total.amount) + '</span>' +
        '<span class="an-hqmeta">' + group.branches.length + '곳 · ' +
          (zero ? '<em class="zero">0원 ' + zero + '곳</em>' : '<em class="ok">0원 없음</em>') + '</span>' +
      '</span>' +
    '</button>';
  }).join('') + '</div>';
}

/* ---------- 히어로 총액 카드 + (2027-01~) 월 한도 칩 ---------- */
function anLimitHTML(model, month) {
  if (month < '2027-01') return '';
  var limit = AN_LIMITS[model.owner] || AN_LIMIT;
  var total = model.summary.total.amount;
  var diff = total - limit;
  var over = diff > 0;
  var text;
  if (diff === 0) text = '월 한도 ' + anAmt(limit) + '원 · 꽉 참';
  else if (over) text = '월 한도 ' + anAmt(limit) + '원 · 초과 +' + anAmt(diff) + '원';
  else text = '월 한도 ' + anAmt(limit) + '원 · 남은 ' + anAmt(-diff) + '원';
  return '<div class="an-limitrow"><span class="an-limit' + (over ? ' is-over' : '') + '" title="2027년 1월 수거분부터 적용 · 기본 월 170만원 · 성진욱 70만원">' +
    anEsc(text) + '</span></div>';
}
function anHeroHTML(model, month) {
  var summary = model.summary;
  var total = summary.total.amount;
  var newPct = total > 0 ? Math.round(summary.new.amount / total * 100) : 0;
  var growthPct = total > 0 ? 100 - newPct : 0;
  var active = model.branches.filter(function (b) { return b.summary.total.count > 0; }).length;
  var parts = String(month).split('-');
  var year = Number(parts[0]);
  var mon = Number(parts[1]);
  var hero = '<section class="an-hero" aria-label="' + year + '년 ' + mon + '월 수거 예정 전체 금액 ' + anManWon(total) + '">' +
    '<div class="an-hero-top"><span class="an-pill">' + year + '년 ' + mon + '월 수거 예정</span><span class="an-hero-basis">통계 수거 월 기준</span></div>' +
    '<div class="an-hero-main"><b class="an-total">' + anManWon(total) + '</b><span class="an-count">' + summary.total.count + '건</span></div>' +
    '<div class="an-ratio" role="img" aria-label="신규 ' + anManWon(summary.new.amount) + ' ' + newPct + '%, 매출증대 ' + anManWon(summary.growth.amount) + ' ' + growthPct + '%">' +
      (total > 0 ? '<i class="an-r-new" style="width:' + newPct + '%"></i><i class="an-r-growth" style="width:' + growthPct + '%"></i>' : '') +
    '</div>' +
    '<div class="an-legend">' +
      '<span><i class="an-dot new"></i>신규 <b>' + anAmt(summary.new.amount) + '</b> <em>' + newPct + '%</em></span>' +
      '<span><i class="an-dot growth"></i>매출증대 <b>' + anAmt(summary.growth.amount) + '</b> <em>' + growthPct + '%</em></span>' +
      '<span class="an-hero-foot">총 ' + summary.total.count + '건 · ' + active + '/' + model.branches.length + '곳</span>' +
    '</div>' +
  '</section>';
  return hero + anLimitHTML(model, month);
}

/* ---------- 포커스 · 스크롤 유지 ---------- */
function anKeepScroll(fn) {
  var y = window.pageYOffset || window.scrollY || 0;
  fn();
  try { window.scrollTo(0, y); } catch (e) { }
}
function anRefocus(fk) {
  if (!fk) return;
  var panel = document.getElementById('analyticsPanel');
  if (!panel) return;
  var nodes = panel.querySelectorAll('[data-an-fk]');
  for (var i = 0; i < nodes.length; i += 1) {
    if (nodes[i].getAttribute('data-an-fk') === fk) {
      try { nodes[i].focus({ preventScroll: true }); } catch (e) { }
      return;
    }
  }
}

/* ---------- 전체 렌더 ---------- */
function renderPerformanceAnalysis() {
  var panel = document.getElementById('analyticsPanel');
  if (!panel || !document.body.classList.contains('view-insight')) return;

  var month = anMonthKey();
  var owner = anResolveOwner();
  performanceOwner = owner;

  var ownerSelect = document.getElementById('analyticsOwner');
  if (ownerSelect && ownerSelect.value !== owner) ownerSelect.value = owner;
  var monthInput = document.getElementById('analyticsMonth');
  var monthLabel = document.getElementById('analyticsMonthLabel');
  if (monthInput) monthInput.value = month;
  if (monthLabel) monthLabel.textContent = anMonthChip(month);

  if (performanceMonth && performanceMonth !== month) performanceOpenBranch = '';
  performanceMonth = month;

  var items = monthlyItems().filter(function (item) { return item.owner === owner; });
  var model = anBuildModel(owner, items);

  if (performanceHqFilter && !model.groups.some(function (group) { return group.hq === performanceHqFilter; })) {
    performanceHqFilter = '';
  }
  if (performanceOpenBranch && !model.branches.some(function (branch) { return branch.name === performanceOpenBranch; })) {
    performanceOpenBranch = '';
  }

  var list = model.branches.slice();
  if (performanceHqFilter) list = list.filter(function (branch) { return branch.hq === performanceHqFilter; });
  list.sort(function (a, b) {
    return (b.summary.total.amount - a.summary.total.amount) || (model.orderIdx[a.name] - model.orderIdx[b.name]);
  });
  var maxAmt = list.reduce(function (m, branch) { return Math.max(m, branch.summary.total.amount); }, 0);

  var listHead = '<div class="an-listhead">' +
    '<span class="t">' + (performanceHqFilter ? anEsc(anShortHq(performanceHqFilter)) + ' · ' : '') + '<b>지점별 수거 예정</b><small>금액 큰 순</small></span>' +
    '<span class="an-key" aria-hidden="true"><i class="new"></i>신규<i class="growth"></i>증대</span>' +
  '</div>';
  var cards = list.length
    ? list.map(function (branch) { return anBranchHTML(branch, maxAmt, model.palette, month); }).join('')
    : '<div class="an-dempty">' + (performanceHqFilter ? anEsc(anShortHq(performanceHqFilter)) + '에 해당하는 지점이 없어요.' : '배정된 지점이 없어요.') + '</div>';

  var body = document.getElementById('analyticsBody');
  if (body) body.innerHTML = anHeroHTML(model, month) + anHqHTML(model) + listHead + '<div class="an-list">' + cards + '</div>';

  var empty = document.getElementById('analyticsEmpty');
  if (empty) {
    empty.hidden = items.length > 0;
    empty.textContent = month + ' 통계 수거로 잡힌 ' + owner + ' 담당 보고가 없습니다.';
  }
  var caption = document.getElementById('analyticsCaption');
  if (caption) {
    caption.textContent = month + ' 통계 수거 월 기준 · ' + owner + ' 담당 ' + model.branches.length + '개 지점 · 신규 + 매출증대 합산';
  }
}

(function () {
  if (window.viewNames && viewNames.indexOf('analytics') < 0) viewNames.push('analytics');

  var ownerSelect = document.getElementById('analyticsOwner');
  if (ownerSelect) {
    ownerNames.forEach(function (owner) {
      var option = document.createElement('option');
      option.value = owner;
      option.textContent = owner === '이승엽' ? owner + ' (내 지점만)' : owner;
      ownerSelect.appendChild(option);
    });
    ownerSelect.addEventListener('change', function () {
      var next = ownerSelect.value;
      if (ownerNames.indexOf(next) < 0) return;
      performanceOwner = next;
      performanceHqFilter = '';
      performanceOpenBranch = '';
      /* 담당자는 앱 전체에서 헤더의 ‘담당자 선택’(#owner) 하나로 정한다 — 화면의 선택을 헤더와 맞춘다 */
      var header = document.getElementById('owner');
      if (header && header.value !== next) {
        header.value = next;
        try { localStorage.setItem('ownerName', next); } catch (e) { }
        try { header.dispatchEvent(new Event('change', { bubbles: true })); }
        catch (e) {
          try {
            var ev = document.createEvent('Event');
            ev.initEvent('change', true, true);
            header.dispatchEvent(ev);
          } catch (err) { }
        }
      } else {
        renderPerformanceAnalysis();
      }
    });
  }

  var panel = document.getElementById('analyticsPanel');
  if (panel) {
    panel.addEventListener('click', function (event) {
      var target = event.target;
      var button = target && target.closest ? target.closest('[data-an-action]') : null;
      if (!button || !panel.contains(button)) return;
      var action = button.getAttribute('data-an-action');
      var fk = button.getAttribute('data-an-fk');
      if (action === 'hq') {
        var hq = button.getAttribute('data-hq') || '';
        performanceHqFilter = (performanceHqFilter === hq) ? '' : hq;
        performanceOpenBranch = '';
        anKeepScroll(renderPerformanceAnalysis);
        anRefocus(fk);
      } else if (action === 'branch') {
        var branch = button.getAttribute('data-branch') || '';
        performanceOpenBranch = (performanceOpenBranch === branch) ? '' : branch;
        anKeepScroll(renderPerformanceAnalysis);
        anRefocus(fk);
      }
    });
  }

  var prev = document.getElementById('analyticsPrevMonth');
  var next = document.getElementById('analyticsNextMonth');
  var label = document.getElementById('analyticsMonthLabel');
  var monthInput = document.getElementById('analyticsMonth');
  if (prev) prev.addEventListener('click', function () { moveMonth(-1); });
  if (next) next.addEventListener('click', function () { moveMonth(1); });
  if (label) label.addEventListener('click', function () { openMonthPicker(monthInput); });
  if (monthInput) monthInput.addEventListener('change', function (event) {
    if (event.target.value) setSelectedMonthFromValue(event.target.value);
  });

  /* 화면 전환(setActiveView) 때 실적·분석 창을 다시 그린다 (plus.js 가 이 함수를 한 겹 더 감싼다) */
  if (typeof window.setActiveView === 'function' && !window.setActiveView.__anWrapped) {
    var baseSetActiveView = window.setActiveView;
    var wrappedSetActiveView = function (view) {
      var out = baseSetActiveView.apply(this, arguments);
      if (view === 'insight' || view === 'analytics') renderPerformanceAnalysis();
      return out;
    };
    wrappedSetActiveView.__anWrapped = true;
    window.setActiveView = wrappedSetActiveView;
  }
})();
