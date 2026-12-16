(function () {
  'use strict';
  function byId(id) { return document.getElementById(id); }
  function escape(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function icon(name) { return '<svg class="ui-icon" aria-hidden="true"><use href="assets/workspace-icons.svg#' + name + '"></use></svg>'; }
  function command(label, name, cls, attrs) { return '<button type="button" class="crm-command ' + (cls || '') + '" ' + (attrs || '') + '>' + icon(name) + escape(label) + '</button>'; }
  var currentOwner = ownerNames.indexOf(ownerInput.value) >= 0 ? ownerInput.value : "";
  var editTarget = null;
  var deleting = null;
  var busyDelete = false;
  var editReturnView = 'today';
  var summary = document.createElement('section');
  summary.className = 'crm-summary';
  summary.id = 'crmSummary';
  summary.setAttribute('aria-label', '내 일일보고');
  document.querySelector('.input-column').prepend(summary);
  document.querySelectorAll('.mobile-tabs [data-view="form"]').forEach(function (tab) {
    tab.querySelector('span').textContent = '내 보고';
    tab.querySelector('use').setAttribute('href', '#users');
  });
  byId('inputContext').hidden = true;
  byId('reportForm').addEventListener('submit', function (event) {
    if (!editingId) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  var deleteDialog = document.createElement('dialog');
  deleteDialog.className = 'crm-dialog';
  deleteDialog.id = 'crmDeleteDialog';
  deleteDialog.setAttribute('aria-labelledby', 'crmDeleteTitle');
  deleteDialog.innerHTML =
    '<header class="crm-dialog-head"><div><span class="crm-delete-eyebrow">보고 관리 / 삭제</span><h2 id="crmDeleteTitle">이 보고를 삭제할까요?</h2></div><button type="button" class="crm-mini" data-delete-cancel aria-label="닫기" title="닫기">' + icon('x') + '</button></header>' +
    '<div class="crm-delete-content"><div class="crm-delete-details" id="crmDeleteDetails"></div>' +
    '<p class="crm-delete-hint">삭제할 보고가 맞는지 한 번 더 확인해주세요.</p>' +
    '<label class="crm-delete-check"><input type="checkbox" id="crmDeleteCheck">삭제할 보고를 확인했습니다</label>' +
    '<p class="crm-dialog-error" id="crmDeleteError" role="alert" hidden></p>' +
    '<div class="crm-dialog-actions">' + command('취소', 'x', '', 'data-delete-cancel') + command('삭제', 'x', 'danger', 'id="crmDeleteConfirm" disabled') + '</div></div>';
  document.body.appendChild(deleteDialog);

  function updateHeading() {
    if (activeViewName() === 'form') {
      var title = editTarget ? '보고 수정' : '내 일일보고';
      if (byId('workspaceTitle').textContent !== title) byId('workspaceTitle').textContent = title;
      if (byId('workspaceSection').textContent !== '보고 현황') byId('workspaceSection').textContent = '보고 현황';
    }
    var formTabLabel = document.querySelector('.mobile-tabs [data-view="form"] span');
    if (formTabLabel) formTabLabel.textContent = editTarget ? '보고 수정' : '내 보고';
    byId('workspaceProfile').hidden = false;
    byId('workspaceReportDate').hidden = false;
    byId('workspaceViewDate').hidden = true;
    var dateText = dayLabel(editingId ? leaveDateValue(dateInput) : selectedTeamDate);
    if (byId('workspaceReportDateText').textContent !== dateText) byId('workspaceReportDateText').textContent = dateText;
    byId('workspaceReportDate').title = editingId ? '보고 날짜 변경' : '보고 조회 날짜 선택';
    byId('workspaceReportDate').setAttribute('aria-label', byId('workspaceReportDate').title);
  }
  new MutationObserver(updateHeading).observe(byId('workspaceTitle'), { childList: true });
  new MutationObserver(updateHeading).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(updateHeading).observe(byId('workspaceReportDateText'), { childList: true });
  new MutationObserver(updateHeading).observe(byId('workspaceProfile'), { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(updateHeading).observe(byId('workspaceReportDate'), { attributes: true, attributeFilter: ['hidden'] });
  byId('workspaceReportDate').addEventListener('click', function (event) {
    event.stopImmediatePropagation();
    if (!reportSaving && !busyDelete) openCalendar(editingId ? 'formDate' : 'day', editingId ? leaveDateValue(dateInput) : selectedTeamDate);
  }, true);
  ownerInput.addEventListener('change', function () {
    currentOwner = ownerInput.value || currentOwner;
    render();
  });
  function updateSummary() {
    var crmUrl = "https://mr-crm-hq8c.vercel.app/plan";
    var validUrl = /^https:\/\//i.test(crmUrl);
    var list = reports.filter(function (report) { return report.owner === currentOwner && report.date === selectedTeamDate; })
      .sort(function (a, b) { return b.createdAt - a.createdAt; });
    var total = list.reduce(function (sum, report) { return sum + report.amount; }, 0);
    var listTitle = selectedTeamDate === todayText ? '오늘 내 보고' : '선택일 내 보고';
    summary.innerHTML =
      '<div class="crm-handoff"><div class="crm-link-heading"><span class="crm-handoff-icon">' + icon('building2') + '</span><span class="crm-link-name">CRM WORKSPACE</span><span class="crm-source">' + icon('circle-check') + '연동</span></div>' +
      '<h3>일일보고 입력은 CRM에서</h3><p>CRM에서 방문 기록을 작성하면<br>일일보고에 자동으로 연동됩니다.</p>' +
      (validUrl ? '<a class="crm-open" href="' + escape(crmUrl) + '" target="_blank" rel="noopener noreferrer"><span>CRM 열기</span>' + icon('building2') + '</a>' : '') +
      '<div class="crm-address">' + (validUrl ? escape(new URL(crmUrl).host + new URL(crmUrl).pathname) : 'CRM 주소 확인 중') + '</div></div>' +
      '<div class="crm-today-heading"><h2>' + listTitle + '<span>' + list.length + '</span></h2><strong>' + escape(won(total)) + '</strong></div>' +
      '<div class="crm-report-list">' + (list.length ? list.map(function (report) {
        return '<article class="crm-today-row"><div class="crm-today-top"><span class="crm-type ' + (report.type === '신규' ? 'is-new' : '') + '">' + (report.type === '신규' ? '신규' : '증대') + '</span><h3 title="' + escape(report.client) + '">' + escape(report.client) + '</h3><strong>' + escape(won(report.amount)) + '</strong></div>' +
          '<div class="crm-today-bottom"><p class="crm-today-meta" title="' + escape(productShortLabel(report.product)) + '">' + escape(report.clientCode) + '<span>·</span>' + escape(report.branchName) + '<strong class="crm-collection">' + escape(reportCollectionText(report)) + '</strong></p><div class="crm-row-actions"><button type="button" class="crm-mini" data-edit-report="' + escape(report.id) + '" aria-label="' + escape(report.client) + ' 수정" title="수정">' + icon('pen-line') + '</button><button type="button" class="crm-mini" data-delete-report="' + escape(report.id) + '" aria-label="' + escape(report.client) + ' 삭제" title="삭제">' + icon('x') + '</button></div></div></article>';
      }).join('') : '<div class="crm-empty">' + (currentOwner ? '등록된 보고가 없습니다.' : '위쪽에서 담당자를 선택해주세요.') + '</div>') + '</div>' +
      '<div class="crm-completion"><button type="button" class="crm-command primary" id="crmCompleteDay">' + icon('circle-check') + '내 보고 완료</button></div>';
    summary.hidden = Boolean(editTarget);
    syncCompletion();
    markEditing();
    updateHeading();
  }
  summary.addEventListener('click', function (event) {
    if (event.target.closest('#crmCompleteDay')) byId('completeDayBtn').click();
    var edit = event.target.closest('[data-edit-report]');
    var remove = event.target.closest('[data-delete-report]');
    if (edit) startEdit(reports.find(function (report) { return report.id === edit.dataset.editReport; }));
    if (remove) deleteData(remove.dataset.deleteReport);
  });
  function syncCompletion() {
    var button = byId('crmCompleteDay');
    var source = byId('completeDayBtn');
    if (!button || !source) return;
    button.disabled = source.disabled;
    var done = dailyStatusMap()[currentOwner] === 'done';
    button.classList.toggle('done', done);
    button.innerHTML = icon('circle-check') + escape(source.textContent.trim());
    button.title = done ? '보고 완료 취소' : '선택 날짜의 내 보고 완료';
  }
  new MutationObserver(syncCompletion).observe(byId('completeDayBtn'), { childList: true, attributes: true, attributeFilter: ['disabled'] });
  var originalRender = render;
  render = function () { originalRender(); updateSummary(); };

  function markEditing() {
    document.querySelectorAll('.report-card').forEach(function (card) {
      var matches = Boolean(editTarget && card.dataset.reportId === editTarget.id);
      card.classList.toggle('crm-edit-target', matches);
    });
  }
  var originalStartEdit = startEdit;
  startEdit = function (item) {
    if (!item || reportSaving || busyDelete) return;
    if (deleteDialog.open) deleteDialog.close();
    if (!editTarget) editReturnView = activeViewName();
    editTarget = Object.assign({}, item);
    originalStartEdit(item);
    currentOwner = ownerInput.value;
    document.body.classList.add('crm-is-editing');
    byId('submitBtn').disabled = false;
    summary.hidden = true;
    markEditing();
    updateHeading();
  };
  function endEdit() {
    editTarget = null;
    document.body.classList.remove('crm-is-editing');
    summary.hidden = false;
    if (!isDesktopLayout()) setActiveView(editReturnView || 'today', false);
    render();
    updateHeading();
  }
  var originalResetAfterSave = resetAfterSave;
  resetAfterSave = function () { originalResetAfterSave(); endEdit(); };
  byId('cancelEditBtn').addEventListener('click', function () { if (!reportSaving) endEdit(); });
  deleteData = async function (id) {
    if (busyDelete || reportSaving) return;
    var item = reports.find(function (r) { return r.id === id; });
    if (!item) return;
    deleting = Object.assign({}, item);
    byId('crmDeleteCheck').checked = false;
    byId('crmDeleteConfirm').disabled = true;
    byId('crmDeleteError').hidden = true;
    byId('crmDeleteDetails').innerHTML = '<div class="crm-delete-report-top"><div class="crm-delete-tags"><span class="crm-type ' + (item.type === '신규' ? 'is-new' : '') + '">' + (item.type === '신규' ? '신규' : '증대') + '</span><span class="crm-collection">' + escape(reportCollectionText(item)) + '</span></div><b>' + escape(won(item.amount)) + '</b></div><strong>' + escape(item.client) + '</strong><p>' + escape(item.clientCode || '코드 없음') + ' · ' + escape(item.branchName) + '</p><dl class="crm-delete-facts"><div><dt>담당자</dt><dd>' + escape(item.owner) + '</dd></div><div><dt>보고 날짜</dt><dd>' + escape(item.date) + '</dd></div></dl>';
    if (!deleteDialog.open) deleteDialog.showModal();
  };
  function endDelete() { if (!busyDelete) { deleting = null; deleteDialog.close(); } }
  deleteDialog.querySelectorAll('[data-delete-cancel]').forEach(function (button) { button.addEventListener('click', endDelete); });
  deleteDialog.addEventListener('cancel', function (event) { event.preventDefault(); endDelete(); });
  byId('crmDeleteCheck').addEventListener('change', function () { byId('crmDeleteConfirm').disabled = busyDelete || !this.checked; });
  byId('crmDeleteConfirm').addEventListener('click', async function () {
    if (!deleting || busyDelete || !byId('crmDeleteCheck').checked) return;
    var target = Object.assign({}, deleting);
    busyDelete = true;
    byId('crmDeleteError').hidden = true;
    var restore = disableControls(deleteDialog);
    byId('crmDeleteConfirm').textContent = '삭제 중…';
    try {
      await api('DELETE', null, '?id=' + encodeURIComponent(target.id) + '&actor=' + encodeURIComponent(currentOwner) + '&expectedUpdatedAt=' + target.updatedAt);
      reports = reports.filter(function (r) { return r.id !== target.id; });
      if (editingId === target.id) { resetFormAll(); endEdit(); }
      busyDelete = false; endDelete(); render(); toast('삭제되었습니다.');
    } catch (error) {
      byId('crmDeleteError').textContent = error.message;
      byId('crmDeleteError').hidden = false;
    } finally {
      busyDelete = false; restore(); byId('crmDeleteConfirm').innerHTML = icon('x') + '삭제';
      byId('crmDeleteConfirm').disabled = !byId('crmDeleteCheck').checked;
    }
  });
  if (activeViewName() === "form" && !editingId) setActiveView("today", false);
  render();
  updateHeading();
})();
