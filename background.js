// Claude Usage Monitor - Background Service Worker
// Session + weekly (7d) usage; SW fetch first, MAIN inject if both missing.

/**
 * Serialized into the page MAIN world. Must stay self-contained (no closure).
 */
async function pageWorldFetchUsageMetrics() {
  async function parseJsonResponse(res) {
    const ct = res.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('application/json')) return null;
    const t = await res.text();
    if (t.length > 2000000) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }

  function isSafeOrgId(raw) {
    const s = String(raw ?? '');
    if (s.length < 8 || s.length > 200) return false;
    return !/[\s<>"'`]/.test(s);
  }

  function normalizePct(raw) {
    if (raw === null || raw === undefined) return null;
    const n = typeof raw === 'string' ? Number.parseFloat(raw) : raw;
    if (typeof n !== 'number' || Number.isNaN(n) || n < 0 || n > 100) {
      return null;
    }
    return Math.round(n);
  }

  function extractOrgList(payload) {
    if (!payload) return [];
    if (Array.isArray(payload)) return payload;
    const keys = ['organizations', 'data', 'items', 'accounts', 'results'];
    for (const k of keys) {
      const v = payload[k];
      if (Array.isArray(v)) return v;
      if (v && typeof v === 'object' && Array.isArray(v.organizations)) {
        return v.organizations;
      }
    }
    const d = payload.data;
    if (d && typeof d === 'object') {
      if (Array.isArray(d.organizations)) return d.organizations;
      if (Array.isArray(d)) return d;
    }
    if (payload.organization && typeof payload.organization === 'object') {
      return [payload.organization];
    }
    return [];
  }

  function extractOrgId(org) {
    if (!org || typeof org !== 'object') return null;
    return (
      org.uuid ||
      org.id ||
      org.organization_id ||
      org.organization_uuid ||
      org.organizationId ||
      null
    );
  }

  function pctFromUsageBlock(block) {
    if (!block || typeof block !== 'object') return null;
    return normalizePct(
      block.utilization_pct ??
        block.utilizationPct ??
        block.utilization_percentage ??
        block.utilization ??
        block.percent_used ??
        block.percentUsed
    );
  }

  function usageLooksLikeUsageEnvelope(usage) {
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
      return false;
    }
    return (
      'five_hour' in usage ||
      'fiveHour' in usage ||
      'seven_day' in usage ||
      'sevenDay' in usage ||
      'session_window' in usage ||
      'sessionWindow' in usage ||
      'session' in usage ||
      'data' in usage
    );
  }

  function extractSessionPctFromUsagePayload(usage) {
    if (!usageLooksLikeUsageEnvelope(usage)) return null;
    const fh =
      usage.five_hour ||
      usage.fiveHour ||
      usage.session_window ||
      usage.sessionWindow ||
      usage.session;
    let p = pctFromUsageBlock(fh);
    if (p !== null) return p;
    if (usage.data && typeof usage.data === 'object') {
      p = extractSessionPctFromUsagePayload(usage.data);
      if (p !== null) return p;
    }
    try {
      const s = JSON.stringify(usage);
      if (s.length > 500000) return null;
      const m = s.match(
        /"five_hour"\s*:\s*\{[\s\S]{0,4000}?"utilization(?:_pct|_percentage)?"\s*:\s*(\d+(?:\.\d+)?)/
      );
      if (m) {
        p = normalizePct(m[1]);
        if (p !== null) return p;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  function extractWeeklyPctFromUsagePayload(usage) {
    if (!usageLooksLikeUsageEnvelope(usage)) return null;
    const sd = usage.seven_day || usage.sevenDay;
    let p = pctFromUsageBlock(sd);
    if (p !== null) return p;
    if (usage.data && typeof usage.data === 'object') {
      p = extractWeeklyPctFromUsagePayload(usage.data);
      if (p !== null) return p;
    }
    try {
      const s = JSON.stringify(usage);
      if (s.length > 500000) return null;
      const m = s.match(
        /"seven_day"\s*:\s*\{[\s\S]{0,4000}?"utilization(?:_pct|_percentage)?"\s*:\s*(\d+(?:\.\d+)?)/
      );
      if (m) {
        p = normalizePct(m[1]);
        if (p !== null) return p;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  function extractUsageMetrics(usage) {
    return {
      sessionPct: extractSessionPctFromUsagePayload(usage),
      weeklyPct: extractWeeklyPctFromUsagePayload(usage),
    };
  }

  const bases = ['https://claude.ai', 'https://www.claude.ai'];
  for (const base of bases) {
    try {
      const orgRes = await fetch(`${base}/api/organizations`, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!orgRes.ok) continue;
      const orgPayload = await parseJsonResponse(orgRes);
      if (!orgPayload) continue;
      const orgs = extractOrgList(orgPayload);
      if (!orgs.length) continue;
      for (const org of orgs) {
        const orgId = extractOrgId(org);
        if (!orgId || !isSafeOrgId(orgId)) continue;
        const usageRes = await fetch(
          `${base}/api/organizations/${encodeURIComponent(orgId)}/usage`,
          {
            credentials: 'include',
            headers: { Accept: 'application/json' },
          }
        );
        if (!usageRes.ok) continue;
        const usage = await parseJsonResponse(usageRes);
        if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
          continue;
        }
        const m = extractUsageMetrics(usage);
        if (m.sessionPct !== null || m.weeklyPct !== null) return m;
      }
    } catch {
      /* try next base */
    }
  }
  return { sessionPct: null, weeklyPct: null };
}

function normalizePct(raw) {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'string' ? Number.parseFloat(raw) : raw;
  if (typeof n !== 'number' || Number.isNaN(n) || n < 0 || n > 100) {
    return null;
  }
  return Math.round(n);
}

function pctFromUsageBlock(block) {
  if (!block || typeof block !== 'object') return null;
  return normalizePct(
    block.utilization_pct ??
      block.utilizationPct ??
      block.utilization_percentage ??
      block.utilization ??
      block.percent_used ??
      block.percentUsed
  );
}

function extractOrgList(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  const keys = ['organizations', 'data', 'items', 'accounts', 'results'];
  for (const k of keys) {
    const v = payload[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object' && Array.isArray(v.organizations)) {
      return v.organizations;
    }
  }
  const d = payload.data;
  if (d && typeof d === 'object') {
    if (Array.isArray(d.organizations)) return d.organizations;
    if (Array.isArray(d)) return d;
  }
  if (payload.organization && typeof payload.organization === 'object') {
    return [payload.organization];
  }
  return [];
}

function isSafeOrgId(raw) {
  const s = String(raw ?? '');
  if (s.length < 8 || s.length > 200) return false;
  return !/[\s<>"'`]/.test(s);
}

function extractOrgId(org) {
  if (!org || typeof org !== 'object') return null;
  return (
    org.uuid ||
    org.id ||
    org.organization_id ||
    org.organization_uuid ||
    org.organizationId ||
    null
  );
}

function usageLooksLikeUsageEnvelope(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
    return false;
  }
  return (
    'five_hour' in usage ||
    'fiveHour' in usage ||
    'seven_day' in usage ||
    'sevenDay' in usage ||
    'session_window' in usage ||
    'sessionWindow' in usage ||
    'session' in usage ||
    'data' in usage
  );
}

function extractSessionPctFromUsagePayload(usage) {
  if (!usageLooksLikeUsageEnvelope(usage)) return null;
  const fh =
    usage.five_hour ||
    usage.fiveHour ||
    usage.session_window ||
    usage.sessionWindow ||
    usage.session;
  let p = pctFromUsageBlock(fh);
  if (p !== null) return p;
  if (usage.data && typeof usage.data === 'object') {
    p = extractSessionPctFromUsagePayload(usage.data);
    if (p !== null) return p;
  }
  try {
    const s = JSON.stringify(usage);
    if (s.length > 500000) return null;
    const m = s.match(
      /"five_hour"\s*:\s*\{[\s\S]{0,4000}?"utilization(?:_pct|_percentage)?"\s*:\s*(\d+(?:\.\d+)?)/
    );
    if (m) {
      p = normalizePct(m[1]);
      if (p !== null) return p;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function extractWeeklyPctFromUsagePayload(usage) {
  if (!usageLooksLikeUsageEnvelope(usage)) return null;
  const sd = usage.seven_day || usage.sevenDay;
  let p = pctFromUsageBlock(sd);
  if (p !== null) return p;
  if (usage.data && typeof usage.data === 'object') {
    p = extractWeeklyPctFromUsagePayload(usage.data);
    if (p !== null) return p;
  }
  try {
    const s = JSON.stringify(usage);
    if (s.length > 500000) return null;
    const m = s.match(
      /"seven_day"\s*:\s*\{[\s\S]{0,4000}?"utilization(?:_pct|_percentage)?"\s*:\s*(\d+(?:\.\d+)?)/
    );
    if (m) {
      p = normalizePct(m[1]);
      if (p !== null) return p;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function extractUsageMetrics(usage) {
  return {
    sessionPct: extractSessionPctFromUsagePayload(usage),
    weeklyPct: extractWeeklyPctFromUsagePayload(usage),
  };
}

async function readJsonValue(response) {
  const ct = response.headers.get('content-type') || '';
  if (!ct.toLowerCase().includes('application/json')) return null;
  const text = await response.text();
  if (text.length > 2000000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * @returns {Promise<{ sessionPct: number|null, weeklyPct: number|null }|null>}
 *         null = could not read org list / network failure (try MAIN).
 */
async function fetchUsageFromOrganizationsApi() {
  const orgUrlCandidates = [
    'https://claude.ai/api/organizations',
    'https://www.claude.ai/api/organizations',
  ];

  for (const orgListUrl of orgUrlCandidates) {
    try {
      const orgRes = await fetch(orgListUrl, {
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          Referer: 'https://claude.ai/',
        },
      });
      if (!orgRes.ok) continue;

      const orgPayload = await readJsonValue(orgRes);
      if (orgPayload === null) continue;

      const orgs = extractOrgList(orgPayload);
      if (!orgs.length) continue;

      const base = orgListUrl.replace(/\/api\/organizations\/?$/, '');

      for (const org of orgs) {
        const orgId = extractOrgId(org);
        if (!orgId || !isSafeOrgId(orgId)) continue;

        const usageUrl = `${base}/api/organizations/${encodeURIComponent(orgId)}/usage`;
        const usageRes = await fetch(usageUrl, {
          credentials: 'include',
          headers: {
            Accept: 'application/json',
            Referer: 'https://claude.ai/',
          },
        });
        if (!usageRes.ok) continue;

        const usage = await readJsonValue(usageRes);
        if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
          continue;
        }

        const m = extractUsageMetrics(usage);
        if (m.sessionPct !== null || m.weeklyPct !== null) return m;
      }
    } catch {
      console.warn('[Claude Usage] Org API attempt failed');
    }
  }
  return null;
}

function isValidSessionPct(n) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
}

function normalizeUsageMetricsResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw.sessionPct;
  const w = raw.weeklyPct;
  const sOk = s === null || s === undefined || isValidSessionPct(s);
  const wOk = w === null || w === undefined || isValidSessionPct(w);
  if (!sOk || !wOk) return null;
  if (
    (s === null || s === undefined) &&
    (w === null || w === undefined)
  ) {
    return null;
  }
  return {
    sessionPct: s === null || s === undefined ? null : Math.round(s),
    weeklyPct: w === null || w === undefined ? null : Math.round(w),
  };
}

async function fetchUsageViaMainWorld(tabId) {
  const injected = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: pageWorldFetchUsageMetrics,
  });
  const first = injected && injected[0];
  return normalizeUsageMetricsResult(first && first.result);
}

async function getUsageMetrics() {
  const sw = await fetchUsageFromOrganizationsApi();
  if (
    sw !== null &&
    (sw.sessionPct !== null || sw.weeklyPct !== null)
  ) {
    return {
      sessionPct: sw.sessionPct,
      weeklyPct: sw.weeklyPct,
    };
  }

  try {
    const tabs = await chrome.tabs.query({
      url: ['https://claude.ai/*', 'https://www.claude.ai/*'],
    });
    const tab =
      tabs.find((t) => t.active) ||
      tabs.find((t) => t.highlighted) ||
      tabs[0];
    if (tab?.id !== undefined) {
      const main = await fetchUsageViaMainWorld(tab.id);
      if (
        main !== null &&
        (main.sessionPct !== null || main.weeklyPct !== null)
      ) {
        return main;
      }
    }
  } catch {
    console.warn('[Claude Usage] MAIN-world fetch failed');
  }

  return { sessionPct: null, weeklyPct: null };
}

/**
 * Toolbar badge: only session % (e.g. "16%"). No weekly on the icon.
 */
function formatToolbarBadge(sessionPct, _weeklyPct) {
  const hasS = sessionPct !== null && sessionPct !== undefined;
  if (hasS) {
    return { text: `${sessionPct}%`, colorPct: sessionPct };
  }
  return { text: '', colorPct: null };
}

function toolbarTooltip(sessionPct, weeklyPct) {
  const hasS = sessionPct !== null && sessionPct !== undefined;
  const hasW = weeklyPct !== null && weeklyPct !== undefined;
  if (!hasS && !hasW) return 'Claude Usage Monitor';
  const parts = [];
  if (hasS) parts.push(`Sesión ${sessionPct}%`);
  if (hasW) parts.push(`Semana ${weeklyPct}%`);
  return `Claude · ${parts.join(' · ')}`;
}

async function applyToolbarBadge(sessionPct, weeklyPct) {
  const { text, colorPct } = formatToolbarBadge(sessionPct, weeklyPct);
  await chrome.action.setTitle({
    title: toolbarTooltip(sessionPct, weeklyPct),
  });
  if (text) {
    await chrome.action.setBadgeText({ text });
    const color =
      colorPct < 50 ? '#10b981' : colorPct < 80 ? '#f59e0b' : '#ef4444';
    await chrome.action.setBadgeBackgroundColor({ color });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function persistUsageData(metrics) {
  const sessionPct = metrics.sessionPct;
  const weeklyPct = metrics.weeklyPct;
  const usageData = {
    percentage: sessionPct,
    weeklyPercentage: weeklyPct,
    label: 'Sesión actual',
    lastUpdated: Date.now(),
  };
  await chrome.storage.local.set({ usageData });

  await applyToolbarBadge(sessionPct, weeklyPct);
  return usageData;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'UPDATE_BADGE') {
    const usePair =
      Object.prototype.hasOwnProperty.call(msg, 'sessionPercentage') ||
      Object.prototype.hasOwnProperty.call(msg, 'weeklyPercentage');
    const s = usePair ? msg.sessionPercentage : msg.percentage;
    const w = usePair ? msg.weeklyPercentage : null;
    void applyToolbarBadge(s, w).catch(() => {});
    return false;
  }

  if (msg.type === 'REFRESH_USAGE') {
    let responded = false;
    const reply = (payload) => {
      if (responded) return;
      responded = true;
      try {
        sendResponse(payload);
      } catch {
        /* message channel already closed */
      }
    };

    (async () => {
      try {
        const metrics = await getUsageMetrics();
        const usageData = await persistUsageData(metrics);
        reply({ ok: true, usageData });
      } catch {
        reply({ ok: false, error: 'refresh_failed' });
      }
    })();
    return true;
  }

  return false;
});

chrome.alarms.create('refreshUsage', { periodInMinutes: 2 });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'refreshUsage') return;
  (async () => {
    try {
      const metrics = await getUsageMetrics();
      await persistUsageData(metrics);
    } catch {
      console.warn('[Claude Usage] Alarm refresh failed');
    }
  })();
});
