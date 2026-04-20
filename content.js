// Claude Usage Monitor - Content Script
// Reads the usage percentage from claude.ai and shows a floating badge

(function () {
  'use strict';

  let usageData = {
    percentage: null,
    weeklyPercentage: null,
    label: 'Sesión actual',
    lastUpdated: null,
  };

  let badge = null;
  let pollInterval = null;

  function isExtensionAlive() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  }

  function safeSendRuntimeMessage(message) {
    try {
      if (!isExtensionAlive()) return;
      chrome.runtime.sendMessage(message);
    } catch {
      /* Extension context invalidated */
    }
  }

  function safeStorageSet(payload, callback) {
    try {
      if (!isExtensionAlive()) {
        if (callback) callback();
        return;
      }
      chrome.storage.local.set(payload, callback);
    } catch {
      if (callback) callback();
    }
  }

  // ─── JSON / API (preferred: billing HTML is often an empty SPA shell) ─────

  /**
   * Pull session % from serialized JSON already in the document (RSC / hydration).
   * ASSUMPTION: Claude embeds `utilization_pct` for the 5h window in page JSON.
   */
  function scrapeUtilizationFromDocumentJson() {
    const haystacks = [];
    if (document.documentElement?.innerHTML) {
      haystacks.push(document.documentElement.innerHTML);
    }
    document.querySelectorAll('script').forEach((s) => {
      const t = s.textContent || '';
      if (t.includes('utilization') || t.includes('five_hour')) {
        haystacks.push(t);
      }
    });

    let best = null;
    for (const text of haystacks) {
      const re =
        /"five_hour"\s*:\s*\{[\s\S]{0,2000}?"utilization_pct"\s*:\s*(\d+(?:\.\d+)?)/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        const v = parseFloat(m[1]);
        if (!isNaN(v) && v >= 0 && v <= 100) best = v;
      }
    }
    return best !== null ? Math.round(best) : null;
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

  function isSafeOrgId(raw) {
    const s = String(raw ?? '');
    if (s.length < 8 || s.length > 200) return false;
    return !/[\s<>"'`]/.test(s);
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

  function extractWeeklyPctFromUsagePayload(usage) {
    if (!usageLooksLikeUsageEnvelope(usage)) return null;
    const sd = usage.seven_day || usage.sevenDay;
    const raw =
      sd?.utilization_pct ??
      sd?.utilizationPct ??
      sd?.utilization_percentage ??
      sd?.utilization ??
      sd?.percent_used ??
      sd?.percentUsed;
    const pct = typeof raw === 'string' ? parseFloat(raw) : raw;
    if (typeof pct === 'number' && !isNaN(pct) && pct >= 0 && pct <= 100) {
      return Math.round(pct);
    }
    if (usage.data && typeof usage.data === 'object') {
      const nested = extractWeeklyPctFromUsagePayload(usage.data);
      if (nested !== null) return nested;
    }
    try {
      const s = JSON.stringify(usage);
      if (s.length > 500000) return null;
      const m = s.match(
        /"seven_day"\s*:\s*\{[\s\S]{0,4000}?"utilization(?:_pct|_percentage)?"\s*:\s*(\d+(?:\.\d+)?)/
      );
      if (m) {
        const v = parseFloat(m[1]);
        if (!isNaN(v) && v >= 0 && v <= 100) return Math.round(v);
      }
    } catch (_e) {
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

  function extractSessionPctFromUsagePayload(usage) {
    if (!usageLooksLikeUsageEnvelope(usage)) return null;
    const fh =
      usage.five_hour ||
      usage.fiveHour ||
      usage.session_window ||
      usage.sessionWindow ||
      usage.session;
    const raw =
      fh?.utilization_pct ??
      fh?.utilizationPct ??
      fh?.utilization_percentage ??
      fh?.utilization ??
      fh?.percent_used ??
      fh?.percentUsed;
    const pct = typeof raw === 'string' ? parseFloat(raw) : raw;
    if (typeof pct === 'number' && !isNaN(pct) && pct >= 0 && pct <= 100) {
      return Math.round(pct);
    }
    if (usage.data && typeof usage.data === 'object') {
      const nested = extractSessionPctFromUsagePayload(usage.data);
      if (nested !== null) return nested;
    }
    try {
      const s = JSON.stringify(usage);
      if (s.length > 500000) return null;
      const m = s.match(
        /"five_hour"\s*:\s*\{[\s\S]{0,4000}?"utilization(?:_pct|_percentage)?"\s*:\s*(\d+(?:\.\d+)?)/
      );
      if (m) {
        const v = parseFloat(m[1]);
        if (!isNaN(v) && v >= 0 && v <= 100) return Math.round(v);
      }
    } catch (_e) {
      /* ignore */
    }
    return null;
  }

  /**
   * Official-style web session usage (undocumented; used by third-party tools).
   * ASSUMPTION: Session cookie is present; first listed org is the active consumer org.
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
          const metrics = extractUsageMetrics(usage);
          if (metrics.sessionPct !== null || metrics.weeklyPct !== null) {
            return metrics;
          }
        }
      } catch {
        console.log('[Claude Usage] Org API attempt failed');
      }
    }
    return null;
  }

  // ─── DOM Scraper ────────────────────────────────────────────────────────────

  function scrapeUsageFromPage() {
    // Strategy 1: Look for progress bar elements with aria or data attributes
    const progressBars = document.querySelectorAll('[role="progressbar"]');
    for (const bar of progressBars) {
      const val = bar.getAttribute('aria-valuenow') ||
        bar.getAttribute('data-value') ||
        bar.getAttribute('value');
      if (val !== null) {
        const pct = parseFloat(val);
        if (!isNaN(pct)) return Math.round(pct);
      }
      // Check style width
      const style = bar.style.width || getComputedStyle(bar).width;
      if (style && style.includes('%')) {
        return Math.round(parseFloat(style));
      }
    }

    // Strategy 2: Embedded JSON (hydration / flight data)
    const fromJson = scrapeUtilizationFromDocumentJson();
    if (fromJson !== null) return fromJson;

    // Strategy 3: Visible copy (EN/ES and compact forms)
    const allText = document.body.innerText || '';
    const usedMatch = allText.match(
      /(\d+(?:\.\d+)?)\s*%\s*(?:us(?:ado|ed)|of|used|complete)/i
    );
    if (usedMatch) {
      return Math.round(parseFloat(usedMatch[1]));
    }

    const compact = allText.match(
      /(?:usage|uso|session|sesi[oó]n)[^\d]{0,40}(\d{1,3})\s*%/i
    );
    if (compact) {
      const v = parseInt(compact[1], 10);
      if (v >= 0 && v <= 100) return v;
    }

    // Strategy 4: Look for progress/meter elements
    const meters = document.querySelectorAll('meter, progress');
    for (const m of meters) {
      if (m.value !== undefined && m.max) {
        return Math.round((m.value / m.max) * 100);
      }
    }

    // Strategy 5: Find elements whose width style is a percentage (usage bars)
    const divs = document.querySelectorAll('div[style*="width"]');
    for (const div of divs) {
      const w = div.style.width;
      if (w && w.endsWith('%')) {
        const pct = parseFloat(w);
        // Only consider reasonable usage values (0-100)
        if (pct >= 0 && pct <= 100) {
          // Check if parent or sibling contains usage-related text
          const parent = div.closest('[class*="usage"], [class*="limit"], [class*="progress"], [class*="quota"]');
          if (parent) return Math.round(pct);
        }
      }
    }

    return null;
  }

  // Fetch the billing/settings page to get usage data
  async function fetchUsageFromSettings() {
    const billingUrls = [
      'https://claude.ai/settings/billing',
      'https://www.claude.ai/settings/billing',
      'https://claude.ai/settings/usage',
      'https://www.claude.ai/settings/usage',
    ];

    try {
      for (const url of billingUrls) {
        const response = await fetch(url, {
          credentials: 'include',
          headers: { Accept: 'text/html' },
        });
        if (!response.ok) continue;

        const html = await response.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        const fromScripts = [];
        doc.querySelectorAll('script').forEach((s) => {
          const t = s.textContent || '';
          if (t.includes('utilization') || t.includes('five_hour')) {
            fromScripts.push(t);
          }
        });
        const scriptBlob = fromScripts.join('\n');
        const mJson = scriptBlob.match(
          /"five_hour"\s*:\s*\{[\s\S]{0,2000}?"utilization_pct"\s*:\s*(\d+(?:\.\d+)?)/
        );
        if (mJson) {
          const v = Math.round(parseFloat(mJson[1]));
          if (!isNaN(v)) return v;
        }

        // Search for percentage text in the fetched page
        const text = doc.body?.innerText || '';
        const match = text.match(
          /(\d+(?:\.\d+)?)\s*%\s*(?:us(?:ado|ed)|of|used)/i
        );
        if (match) return Math.round(parseFloat(match[1]));

        // Search progress bars
        const bars = doc.querySelectorAll('[role="progressbar"]');
        for (const bar of bars) {
          const val = bar.getAttribute('aria-valuenow');
          if (val) return Math.round(parseFloat(val));
        }

        // Search style widths in billing page
        const styledDivs = doc.querySelectorAll('div[style*="width"]');
        for (const div of styledDivs) {
          const w = div.style.width;
          if (w && w.endsWith('%')) {
            const pct = parseFloat(w);
            if (pct > 0 && pct <= 100) return Math.round(pct);
          }
        }
      }

      return null;
    } catch {
      console.log('[Claude Usage] Could not fetch settings page');
      return null;
    }
  }

  // ─── Badge UI ────────────────────────────────────────────────────────────────

  function createBadge() {
    if (badge) return;

    badge = document.createElement('div');
    badge.id = 'claude-usage-badge';
    badge.innerHTML = `
      <div class="cub-inner">
        <div class="cub-icon">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
          </svg>
        </div>
        <div class="cub-metrics">
          <div class="cub-metric">
            <span class="cub-label">Sesión</span>
            <span class="cub-value" id="cub-value-session">--</span>
          </div>
          <div class="cub-metric">
            <span class="cub-label">Semana</span>
            <span class="cub-value" id="cub-value-weekly">--</span>
          </div>
        </div>
        <div class="cub-ring">
          <svg viewBox="0 0 36 36" class="cub-circle-svg">
            <circle class="cub-circle-bg" cx="18" cy="18" r="15.9" fill="none" stroke-width="2.5"/>
            <circle class="cub-circle-fill" id="cub-circle" cx="18" cy="18" r="15.9" fill="none" stroke-width="2.5"
              stroke-dasharray="100 100" stroke-dashoffset="0" stroke-linecap="round"/>
          </svg>
        </div>
        <button class="cub-refresh" id="cub-refresh" title="Actualizar">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="M23 4v6h-6M1 20v-6h6"/>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
          </svg>
        </button>
      </div>
      <div class="cub-tooltip">
        <div class="cub-tooltip-title">Claude Usage Monitor</div>
        <div class="cub-tooltip-row">
          <span>Sesión (5 h)</span>
          <span id="cub-tip-val-session">--</span>
        </div>
        <div class="cub-tooltip-bar">
          <div class="cub-tooltip-fill" id="cub-tip-fill-session" style="width:0%"></div>
        </div>
        <div class="cub-tooltip-row">
          <span>Semana (7 días)</span>
          <span id="cub-tip-val-weekly">--</span>
        </div>
        <div class="cub-tooltip-bar">
          <div class="cub-tooltip-fill" id="cub-tip-fill-weekly" style="width:0%"></div>
        </div>
        <div class="cub-tooltip-updated" id="cub-tip-updated">Actualizando...</div>
      </div>
    `;

    document.body.appendChild(badge);

    // Drag to reposition
    makeDraggable(badge);

    // Refresh button
    document.getElementById('cub-refresh').addEventListener('click', (e) => {
      e.stopPropagation();
      refreshUsage();
    });

    // Toggle expanded on click
    badge.addEventListener('click', () => {
      badge.classList.toggle('cub-expanded');
    });

    // Close tooltip on outside click
    document.addEventListener('click', (e) => {
      if (!badge.contains(e.target)) {
        badge.classList.remove('cub-expanded');
      }
    });
  }

  function colorForPct(pct) {
    if (pct === null || pct === undefined) return '#6b7280';
    if (pct < 50) return '#10b981';
    if (pct < 80) return '#f59e0b';
    return '#ef4444';
  }

  function levelForPct(pct) {
    if (pct === null || pct === undefined) return 'low';
    if (pct < 50) return 'low';
    if (pct < 80) return 'medium';
    return 'high';
  }

  function updateBadge(sessionPct, weeklyPct) {
    if (!badge) createBadge();

    const valSession = document.getElementById('cub-value-session');
    const valWeekly = document.getElementById('cub-value-weekly');
    const circleEl = document.getElementById('cub-circle');
    const tipValS = document.getElementById('cub-tip-val-session');
    const tipValW = document.getElementById('cub-tip-val-weekly');
    const tipFillS = document.getElementById('cub-tip-fill-session');
    const tipFillW = document.getElementById('cub-tip-fill-weekly');
    const tipUpdated = document.getElementById('cub-tip-updated');

    const dispS = sessionPct !== null && sessionPct !== undefined ? `${sessionPct}%` : '--';
    const dispW = weeklyPct !== null && weeklyPct !== undefined ? `${weeklyPct}%` : '--';
    if (valSession) valSession.textContent = dispS;
    if (valWeekly) valWeekly.textContent = dispW;
    if (tipValS) tipValS.textContent = dispS;
    if (tipValW) tipValW.textContent = dispW;

    const ringPct =
      sessionPct !== null && sessionPct !== undefined
        ? sessionPct
        : weeklyPct;
    if (circleEl && ringPct !== null && ringPct !== undefined) {
      const circumference = 100;
      circleEl.setAttribute(
        'stroke-dasharray',
        `${ringPct} ${circumference - ringPct}`
      );
      const c = colorForPct(ringPct);
      circleEl.style.stroke = c;
      const levelSrc =
        sessionPct !== null && sessionPct !== undefined
          ? sessionPct
          : weeklyPct;
      badge.setAttribute('data-level', levelForPct(levelSrc));
    }

    if (tipFillS && sessionPct !== null && sessionPct !== undefined) {
      tipFillS.style.width = `${sessionPct}%`;
      tipFillS.style.background = colorForPct(sessionPct);
    } else if (tipFillS) {
      tipFillS.style.width = '0%';
    }

    if (tipFillW && weeklyPct !== null && weeklyPct !== undefined) {
      tipFillW.style.width = `${weeklyPct}%`;
      tipFillW.style.background = colorForPct(weeklyPct);
    } else if (tipFillW) {
      tipFillW.style.width = '0%';
    }

    const now = new Date().toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
    });
    if (tipUpdated) tipUpdated.textContent = `Actualizado: ${now}`;

    safeSendRuntimeMessage({
      type: 'UPDATE_BADGE',
      sessionPercentage: sessionPct,
      weeklyPercentage: weeklyPct,
    });
  }

  // ─── Draggable ───────────────────────────────────────────────────────────────

  function makeDraggable(el) {
    let isDragging = false;
    let startX, startY, startLeft, startTop;

    el.addEventListener('mousedown', (e) => {
      if (e.target.closest('.cub-refresh')) return;
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const rect = el.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;
      el.style.transition = 'none';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.left = `${startLeft + dx}px`;
      el.style.top = `${startTop + dy}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
      el.style.transition = '';
      safeStorageSet({
        badgeLeft: el.style.left,
        badgeTop: el.style.top,
      });
    });
  }

  // ─── Refresh Logic ───────────────────────────────────────────────────────────

  async function refreshUsage() {
    const refreshBtn = document.getElementById('cub-refresh');
    const valSession = document.getElementById('cub-value-session');
    const valWeekly = document.getElementById('cub-value-weekly');

    if (!isExtensionAlive()) {
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
      return;
    }

    if (valSession) valSession.textContent = '...';
    if (valWeekly) valWeekly.textContent = '...';
    if (refreshBtn) refreshBtn.classList.add('spinning');

    try {
      let sessionPct = null;
      let weeklyPct = null;

      const api = await fetchUsageFromOrganizationsApi();
      if (api) {
        sessionPct = api.sessionPct;
        weeklyPct = api.weeklyPct;
      }
      if (sessionPct === null) {
        sessionPct = scrapeUsageFromPage();
      }
      if (sessionPct === null && weeklyPct === null) {
        sessionPct = await fetchUsageFromSettings();
      }

      usageData.percentage = sessionPct;
      usageData.weeklyPercentage = weeklyPct;
      usageData.lastUpdated = Date.now();

      updateBadge(sessionPct, weeklyPct);

      safeStorageSet({ usageData });
    } finally {
      if (refreshBtn) refreshBtn.classList.remove('spinning');
    }
  }

  // ─── Init ────────────────────────────────────────────────────────────────────

  async function init() {
    // Restore badge position
    try {
      if (!isExtensionAlive()) return;
      chrome.storage.local.get(['badgeLeft', 'badgeTop', 'usageData'], (data) => {
        if (!isExtensionAlive()) return;
        createBadge();

        if (data.badgeLeft && data.badgeTop) {
          badge.style.left = data.badgeLeft;
          badge.style.top = data.badgeTop;
          badge.style.right = 'auto';
          badge.style.bottom = 'auto';
        }

        if (data.usageData) {
          updateBadge(
            data.usageData.percentage,
            data.usageData.weeklyPercentage
          );
        }
      });
    } catch {
      /* invalidated */
    }

    // Initial fetch
    await refreshUsage();

    // Poll every 2 minutes
    pollInterval = setInterval(refreshUsage, 2 * 60 * 1000);
  }

  // Wait for page to be ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 1500);
  }

  // Listen for messages from this extension only; single sendResponse per message
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;
    if (!sender || sender.id !== chrome.runtime.id) return false;

    let responded = false;
    const reply = (payload) => {
      if (responded) return;
      responded = true;
      try {
        sendResponse(payload);
      } catch {
        /* channel closed */
      }
    };

    if (msg.type === 'GET_USAGE') {
      reply({ usageData });
      return false;
    }
    if (msg.type === 'REFRESH') {
      refreshUsage()
        .then(() => reply({ ok: true, usageData }))
        .catch(() => reply({ ok: false, error: 'refresh_failed' }));
      return true;
    }
    return false;
  });

})();
