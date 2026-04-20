// Claude Usage Monitor - Popup Script

function colorForPct(pct) {
  if (pct === null || pct === undefined) return '#6b7280';
  if (pct < 50) return '#10b981';
  if (pct < 80) return '#f59e0b';
  return '#ef4444';
}

function statusTextForPct(pct) {
  if (pct === null || pct === undefined) return '?';
  if (pct < 50) return '🟢 Bien';
  if (pct < 80) return '🟡 Moderado';
  return '🔴 Alto';
}

function applyRingBar(pct, ringEl, barEl, remainEl, pctEl) {
  if (pct === null || pct === undefined) {
    if (pctEl) pctEl.textContent = '--';
    if (remainEl) remainEl.textContent = '--';
    ringEl.setAttribute('stroke-dasharray', '0 87.96');
    ringEl.style.stroke = '#6b7280';
    barEl.style.width = '0%';
    return;
  }
  if (pctEl) pctEl.textContent = `${pct}%`;
  const circ = 87.96;
  const filled = (pct / 100) * circ;
  ringEl.setAttribute(
    'stroke-dasharray',
    `${filled.toFixed(2)} ${(circ - filled).toFixed(2)}`
  );
  const color = colorForPct(pct);
  ringEl.style.stroke = color;
  barEl.style.width = `${pct}%`;
  barEl.style.background = color;
  if (remainEl) remainEl.textContent = `${100 - pct}%`;
}

function updateUI(sessionPct, weeklyPct) {
  const pctEl = document.getElementById('popup-pct');
  const ringEl = document.getElementById('popup-ring');
  const barEl = document.getElementById('popup-bar');
  const remainEl = document.getElementById('popup-remaining');
  const weekPctEl = document.getElementById('popup-week-pct');
  const weekRing = document.getElementById('popup-week-ring');
  const weekBar = document.getElementById('popup-week-bar');
  const weekRemain = document.getElementById('popup-remaining-week');
  const statusEl = document.getElementById('popup-status');

  const noSession = sessionPct === null || sessionPct === undefined;
  const noWeekly = weeklyPct === null || weeklyPct === undefined;

  if (noSession && noWeekly) {
    pctEl.textContent = '--';
    weekPctEl.textContent = '--';
    remainEl.textContent = '--';
    weekRemain.textContent = '--';
    ringEl.setAttribute('stroke-dasharray', '0 87.96');
    weekRing.setAttribute('stroke-dasharray', '0 87.96');
    ringEl.style.stroke = '#6b7280';
    weekRing.style.stroke = '#6b7280';
    barEl.style.width = '0%';
    weekBar.style.width = '0%';
    statusEl.textContent = '?';
    return;
  }

  applyRingBar(sessionPct, ringEl, barEl, remainEl, pctEl);
  applyRingBar(weeklyPct, weekRing, weekBar, weekRemain, weekPctEl);

  const statusSource = noSession ? weeklyPct : sessionPct;
  statusEl.textContent = statusTextForPct(statusSource);
}

async function loadData() {
  chrome.storage.local.get(['usageData'], (data) => {
    if (data.usageData) {
      updateUI(data.usageData.percentage, data.usageData.weeklyPercentage);
      if (data.usageData.lastUpdated) {
        const t = new Date(data.usageData.lastUpdated);
        const timeStr = t.toLocaleTimeString('es-CO', {
          hour: '2-digit',
          minute: '2-digit',
        });
        document.getElementById('popup-time').textContent =
          `Última actualización: ${timeStr}`;
      }
    } else {
      updateUI(null, null);
      document.getElementById('popup-time').textContent =
        'Abre claude.ai para comenzar';
    }
  });
}

document.getElementById('btn-refresh').addEventListener('click', () => {
  const btn = document.getElementById('btn-refresh');
  const timeEl = document.getElementById('popup-time');
  btn.textContent = '⏳ Actualizando...';
  btn.disabled = true;

  chrome.runtime.sendMessage({ type: 'REFRESH_USAGE' }, (res) => {
    const err = chrome.runtime.lastError;
    if (err) {
      timeEl.textContent = 'Error al contactar la extensión';
      console.warn('[Claude Usage popup] message failed');
    } else if (res && res.ok === false) {
      timeEl.textContent =
        res.error === 'refresh_failed'
          ? 'No se pudo actualizar. Abre claude.ai e inténtalo de nuevo.'
          : 'No se pudo actualizar';
    } else if (
      res &&
      res.usageData &&
      (res.usageData.percentage === null ||
        res.usageData.percentage === undefined) &&
      (res.usageData.weeklyPercentage === null ||
        res.usageData.weeklyPercentage === undefined)
    ) {
      timeEl.textContent =
        'Inicia sesión en claude.ai o revisa la consola de la extensión';
    }

    loadData();
    btn.textContent = '↻ Actualizar';
    btn.disabled = false;
  });
});

document.getElementById('btn-settings').addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://claude.ai/settings/usage' });
});

loadData();
