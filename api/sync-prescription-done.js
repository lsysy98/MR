const crypto = require('node:crypto');
const storage = require('../lib/storage');
const salesPlan = require('./sales-plan-integration');

const DEFAULT_ACTOR = 'CRM 자동연동';
const MAX_ACTOR_LENGTH = 80;
const MAX_OPERATION_ID_LENGTH = 120;
const OPERATION_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const CONFLICT_CODES = ['report_conflict', 'report_not_found', 'operation_conflict'];

function httpError(status, code, message) {
  const error = new Error(message || code);
  error.status = status;
  error.code = code;
  return error;
}

function invalid(message) {
  return httpError(400, 'invalid_request', message);
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = String(name || '').toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() !== target) continue;
    const first = Array.isArray(value) ? value[0] : value;
    return typeof first === 'string' ? first : '';
  }
  return '';
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function extractApiKeys(headers) {
  const keys = [];
  const authorization = headerValue(headers, 'authorization').trim();
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
  if (bearer) keys.push(bearer[1].trim());
  const xApiKey = headerValue(headers, 'x-api-key').trim();
  if (xApiKey) keys.push(xApiKey);
  return keys.filter(Boolean);
}

function isAuthorized(headers, expectedKey) {
  if (!expectedKey) return false;
  return extractApiKeys(headers).some((candidate) => safeEqual(candidate, expectedKey));
}

function parseCollectionYearMonth(body) {
  const hasYm = body.collectionYm !== undefined && body.collectionYm !== null;
  const hasYear = body.collectionYear !== undefined && body.collectionYear !== null;
  const hasMonth = body.collectionMonth !== undefined && body.collectionMonth !== null;
  let year = null;
  let month = null;

  if (hasYm) {
    if (typeof body.collectionYm !== 'string') throw invalid('collectionYm은 "YYYY-MM" 형식의 문자열이어야 합니다.');
    const matched = /^(\d{4})-(\d{1,2})$/.exec(body.collectionYm.trim());
    if (!matched) throw invalid('collectionYm은 "YYYY-MM" 형식이어야 합니다.');
    year = Number(matched[1]);
    month = Number(matched[2]);
    if (year < 2000 || year > 2100 || month < 1 || month > 12) throw invalid('collectionYm의 연·월을 확인해주세요.');
  }
  if (hasYear || hasMonth) {
    if (!hasYear || !hasMonth) throw invalid('collectionYear와 collectionMonth는 함께 보내야 합니다.');
    if (typeof body.collectionYear !== 'number' || !Number.isInteger(body.collectionYear) || body.collectionYear < 2000 || body.collectionYear > 2100) {
      throw invalid('collectionYear는 2000~2100 사이의 정수여야 합니다.');
    }
    if (typeof body.collectionMonth !== 'number' || !Number.isInteger(body.collectionMonth) || body.collectionMonth < 1 || body.collectionMonth > 12) {
      throw invalid('collectionMonth는 1~12 사이의 정수여야 합니다.');
    }
    if (hasYm && (body.collectionYear !== year || body.collectionMonth !== month)) {
      throw invalid('collectionYm과 collectionYear/collectionMonth가 서로 다릅니다.');
    }
    year = body.collectionYear;
    month = body.collectionMonth;
  }
  return { year, month };
}

function validateInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('요청 본문은 JSON 객체여야 합니다.');
  if (typeof body.clientCode !== 'string' || !body.clientCode.trim()) throw invalid('clientCode가 필요합니다.');
  const clientCode = body.clientCode.trim();
  if (clientCode.length > 40) throw invalid('clientCode가 너무 깁니다.');

  const { year, month } = parseCollectionYearMonth(body);

  let done = true;
  if (body.done !== undefined && body.done !== null) {
    if (typeof body.done !== 'boolean') throw invalid('done은 true 또는 false여야 합니다.');
    done = body.done;
  }

  let actor = DEFAULT_ACTOR;
  if (body.actor !== undefined && body.actor !== null) {
    if (typeof body.actor !== 'string') throw invalid('actor는 문자열이어야 합니다.');
    actor = body.actor.trim().slice(0, MAX_ACTOR_LENGTH) || DEFAULT_ACTOR;
  }

  let operationId = null;
  if (body.operationId !== undefined && body.operationId !== null) {
    if (typeof body.operationId !== 'string') throw invalid('operationId는 문자열이어야 합니다.');
    const trimmed = body.operationId.trim();
    if (trimmed) {
      if (trimmed.length > MAX_OPERATION_ID_LENGTH || !OPERATION_ID_PATTERN.test(trimmed)) {
        throw invalid('operationId는 영문·숫자·"._:-"만 쓰는 120자 이하 문자열이어야 합니다.');
      }
      operationId = trimmed;
    }
  }

  let dryRun = false;
  if (body.dryRun !== undefined && body.dryRun !== null) {
    if (typeof body.dryRun !== 'boolean') throw invalid('dryRun은 true 또는 false여야 합니다.');
    dryRun = body.dryRun;
  }

  return { clientCode, year, month, done, actor, operationId, dryRun };
}

function summarize(row, prescriptionDone) {
  return {
    id: row.id,
    client: row.client || '',
    owner: row.owner || '',
    date: row.report_date || '',
    collectionYear: row.collection_year == null || row.collection_year === '' ? null : Number(row.collection_year),
    collectionMonth: row.collection_month == null || row.collection_month === '' ? null : Number(row.collection_month),
    prescriptionDone: Boolean(prescriptionDone)
  };
}

function matchesTarget(row, clientCode, year, month) {
  if (String(row.client_code || '').trim() !== clientCode) return false;
  if (year === null) return true;
  return Number(row.collection_year) === year && Number(row.collection_month) === month;
}

function createHandler(overrides = {}) {
  const supabase = overrides.supabase || storage.supabase;
  const readAll = overrides.readAll || storage.readAll;
  const retryPendingSalesPlanEvents = overrides.retryPendingSalesPlanEvents || salesPlan.retryPendingSalesPlanEvents;
  const json = overrides.json || storage.json;
  const readBody = overrides.readBody || storage.readBody;
  const now = overrides.now || (() => Date.now());
  const randomUUID = overrides.randomUUID || (() => crypto.randomUUID());
  const getEnv = () => overrides.env || process.env;

  return async function handler(req, res) {
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return json(res, 405, { ok: false, error: 'method_not_allowed', code: 'method_not_allowed' });
      }

      const expectedKey = String(getEnv().CRM_SYNC_API_KEY || '').trim();
      if (!expectedKey) {
        return json(res, 503, { ok: false, error: 'sync_not_configured', code: 'sync_not_configured' });
      }
      if (!isAuthorized(req.headers, expectedKey)) {
        return json(res, 401, { ok: false, error: 'unauthorized', code: 'unauthorized' });
      }

      let body;
      try { body = await readBody(req); }
      catch (_) { throw invalid('요청 본문이 올바른 JSON이 아닙니다.'); }

      const input = validateInput(body);
      const { clientCode, year, month, done, actor, dryRun } = input;

      const rows = await readAll('reports');
      if (!Array.isArray(rows)) throw new Error('reports_response_invalid');
      const targets = rows
        .filter((row) => matchesTarget(row, clientCode, year, month))
        .sort((a, b) => String(a.report_date || '').localeCompare(String(b.report_date || '')) || String(a.id).localeCompare(String(b.id)));

      const baseOperationId = input.operationId || `crm-sync-${now()}-${randomUUID()}`;
      let updated = 0;
      let alreadyMatched = 0;
      let skipped = 0;
      const reports = [];

      for (const row of targets) {
        const current = Boolean(row.prescription_done);
        if (current === done) {
          alreadyMatched++;
          reports.push(summarize(row, current));
          continue;
        }
        if (dryRun) {
          reports.push(summarize(row, current));
          continue;
        }
        try {
          const result = await supabase('rpc/mutate_report_safe', {
            method: 'POST',
            body: JSON.stringify({
              p_action: 'update',
              p_report: { id: row.id, prescription_done: done },
              p_expected_updated_at: Number(row.updated_at),
              p_operation_id: `${baseOperationId}:${row.id}`,
              p_actor: actor
            })
          });
          const saved = result && result.row ? result.row : null;
          updated++;
          reports.push(summarize(saved ? { ...row, ...saved } : row, saved ? Boolean(saved.prescription_done) : done));
        } catch (error) {
          if (error && CONFLICT_CODES.includes(error.message)) {
            skipped++;
            reports.push(summarize(row, current));
            continue;
          }
          throw error;
        }
      }

      if (!dryRun && updated > 0) {
        try { await retryPendingSalesPlanEvents(supabase, 3); }
        catch (_) { /* 보고 변경은 이미 저장됐으므로 outbox 정리는 다음 기회에 다시 시도한다. */ }
      }

      return json(res, 200, {
        ok: true,
        dryRun,
        clientCode,
        matched: targets.length,
        updated,
        alreadyMatched,
        skipped,
        reports
      });
    } catch (error) {
      if (error && error.status) {
        return json(res, error.status, { ok: false, error: error.code, code: error.code, message: error.message });
      }
      if (error && ['PGRST202', '42883', '42P01', '42703'].includes(error.code)) {
        return json(res, 503, { ok: false, error: 'upgrade_required', code: 'upgrade_required' });
      }
      console.error('sync-prescription-done failed', error && error.message);
      return json(res, 500, { ok: false, error: 'server_error', code: (error && error.code) || 'server_error' });
    }
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
handler.validateInput = validateInput;

module.exports = handler;
