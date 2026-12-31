    // Single source of truth for the version shown on the page and written to SARIF.
    const SITE_VERSION = '1.5.0';
    const REPO_URL = 'https://github.com/yunusarda-sudo/mcp-benchmark';

    const formatCount = (n) => n.toLocaleString('en-US');

    // Small DOM helper: every piece of dynamic text goes through textContent.
    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    // Toast Notification System
    function showToast(message, type = 'success') {
      const toast = el('div', type === 'error' ? 'toast error' : 'toast', type === 'error' ? `Error: ${message}` : message);
      document.getElementById('toast-container').appendChild(toast);
      setTimeout(() => toast.remove(), 3500);
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
        showToast('Could not copy to clipboard: ' + (err && err.message ? err.message : 'permission denied'), 'error');
        return false;
      }
    }

    const motionReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Copy buttons next to the install snippets.
    async function copySnippet(button, sourceId) {
      const label = button.firstElementChild;
      if (!(await copyText(document.getElementById(sourceId).textContent))) return;
      label.textContent = 'Copied';
      showToast('Copied to clipboard.');
      setTimeout(() => { label.textContent = 'Copy'; }, 2000);
    }

    // Tab Switching
    const TABS = ['auditor', 'leaderboard', 'rules'];

    function switchTab(tab) {
      TABS.forEach(t => {
        const button = document.getElementById(`nav-${t}`);
        const active = t === tab;
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
        document.getElementById(`tab-${t}-content`).classList.toggle('hidden', !active);
      });
      if (tab === 'leaderboard') {
        renderLeaderboard(currentSearchText());
        ensureRegistry();
      }
      if (tab === 'rules') renderRules();
      if (tab === 'auditor') drawLeaders();
    }

    // Arrow, Home and End keys move between tabs (roving tabindex).
    function onTabKeydown(e) {
      const index = TABS.findIndex(t => e.target.id === `nav-${t}`);
      const step = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[e.key];
      if (index === -1 || step === undefined) return;
      e.preventDefault();
      const next = TABS[(step + TABS.length) % TABS.length];
      switchTab(next);
      document.getElementById(`nav-${next}`).focus();
    }

    // Auditor State
    const jsonInput = document.getElementById('json-input');
    const presetChips = document.getElementById('preset-chips');
    const sourceStatus = document.getElementById('audit-source-status');
    const jsonError = document.getElementById('json-error');
    const editorDrawer = document.getElementById('editor-drawer');
    const onlyIssuesToggle = document.getElementById('only-issues');
    const btnAutoFix = document.getElementById('btn-autofix');
    const btnFormat = document.getElementById('btn-format');
    const btnClear = document.getElementById('btn-clear');
    const btnCopyBadge = document.getElementById('btn-copy-badge');
    const btnExportSarif = document.getElementById('btn-export-sarif');
    const modelCostSelector = document.getElementById('model-cost-selector');

    let currentAuditResult = null;

    // Descriptive preset names; grade and TQI are computed from the engine at init.
    const PRESET_LABELS = {
      betterstack: 'BetterStack MCP',
      postgres: 'PostgreSQL Database',
      github: 'GitHub VCS Tools',
      sample_fluffy: 'Fluffy Descriptions & Loose Schema',
      malicious: 'Prompt Injection & Secret Leak',
    };

    const AUTO_AUDIT_DELAY_MS = 350;
    const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
    let currentSource = { label: 'Your JSON', kind: 'pasted' };
    let autoAuditTimer = null;

    function presetScore(name) {
      try {
        const lib = window.McpBenchmark;
        return lib.benchmarkServer(lib.extractTools(lib.PRESETS[name]));
      } catch (err) {
        console.warn('Could not score preset', name, err);
        return null;
      }
    }

    function renderPresetChips() {
      presetChips.replaceChildren(...Object.entries(PRESET_LABELS).map(([name, label]) => {
        const result = presetScore(name);
        const chip = el('button');
        chip.type = 'button';
        chip.dataset.preset = name;
        chip.append(el('span', '', label));
        if (result) chip.append(el('b', '', result.grade));
        chip.addEventListener('click', () => loadPreset(name));
        return chip;
      }));
    }

    function setSource(label, kind) {
      currentSource = { label, kind };
    }

    function renderSourceStatus(toolCount, result) {
      const kindLabel = { example: 'Example', registry: 'Registry', file: 'File', pasted: 'Pasted' }[currentSource.kind] || '';
      const link = el('a', '', 'See the result');
      link.href = '#result';
      sourceStatus.replaceChildren(
        'Auditing ',
        el('strong', '', currentSource.label),
        el('span', 'kind', ` (${kindLabel.toLowerCase()}): grade ${result.grade}, ${result.overallTQI} of 100.`),
        link,
      );
      document.getElementById('char-count').textContent = `${toolCount} tool${toolCount === 1 ? '' : 's'}`;
    }

    function loadJsonText(text, label, kind) {
      jsonInput.value = text;
      setSource(label, kind);
      editorDrawer.open = false;
      runAudit();
    }

    function loadPreset(name) {
      const preset = window.McpBenchmark.PRESETS[name];
      if (preset) loadJsonText(JSON.stringify(preset, null, 2), PRESET_LABELS[name] || name, 'example');
    }

    function runAudit() {
      const text = jsonInput.value.trim();
      if (!text) {
        jsonError.textContent = '';
        resetScorecard();
        sourceStatus.textContent = 'Nothing to audit yet. Search the registry, upload a file or paste JSON.';
        document.getElementById('char-count').textContent = '0 tools';
        return;
      }
      try {
        const tools = window.McpBenchmark.extractTools(JSON.parse(text));
        const result = window.McpBenchmark.benchmarkServer(tools);
        jsonError.textContent = '';
        currentAuditResult = result;
        renderScorecard(result);
        renderSourceStatus(tools.length, result);
      } catch (err) {
        resetScorecard();
        document.getElementById('char-count').textContent = '0 tools';
        jsonError.textContent = err.message;
        sourceStatus.replaceChildren(el('strong', '', `Can't read this JSON: ${err.message}`));
        if (!editorDrawer.open) editorDrawer.open = true;
      }
    }

    function scheduleAutoAudit() {
      clearTimeout(autoAuditTimer);
      autoAuditTimer = setTimeout(runAudit, AUTO_AUDIT_DELAY_MS);
    }

    function showResult(hasResult) {
      document.getElementById('result-body').classList.toggle('hidden', !hasResult);
      document.getElementById('result-empty').classList.toggle('hidden', hasResult);
    }

    function resetScorecard() {
      currentAuditResult = null;
      showResult(false);
      updateCostEstimate();
      document.getElementById('findings-list').replaceChildren();
      btnAutoFix.disabled = true;
    }

    function buildFindingItem(f) {
      const severity = SEVERITY_ORDER.includes(f.severity) ? f.severity : 'warning';
      const item = el('div', 'finding');
      item.append(
        el('span', `severity ${severity}`, f.severity),
        el('code', '', f.code),
        el('p', '', f.message),
        el('p', 'suggestion', `Fix: ${f.suggestion}`)
      );
      return item;
    }

    const MAX_ISSUES_SHOWN_OPEN = 6;
    const SEVERITY_ORDER = ['critical', 'high', 'warning', 'info'];

    function buildAuditToolRow(tool, index) {
      const lib = window.McpBenchmark;
      const score = tool.metrics.overallScore;
      const grade = lib.gradeFromScore(score);
      const issues = tool.diagnostics || [];

      const row = el('details', 'ticket');
      // Rows are sorted worst-first: always expand the worst one, others only when short.
      row.open = issues.length > 0 && (index === 0 || issues.length <= MAX_ISSUES_SHOWN_OPEN);
      const summary = el('summary');
      const gradeCell = el('span', 'ticket-grade');
      gradeCell.append(el('span', 'stamp mini', grade), el('span', '', `${score} / 100`));
      const issueText = issues.length === 0 ? 'No issues' : `${issues.length} issue${issues.length === 1 ? '' : 's'}`;
      summary.append(
        el('span', 'ticket-name', tool.toolName),
        gradeCell,
        el('span', 'ticket-tokens', `${tool.tokenCount} tok`),
        el('span', issues.length ? 'ticket-issues has' : 'ticket-issues', issueText),
      );
      row.append(summary);
      if (issues.length) {
        const body = el('div', 'finding-list');
        const rank = d => SEVERITY_ORDER.indexOf(d.severity) === -1 ? SEVERITY_ORDER.length : SEVERITY_ORDER.indexOf(d.severity);
        [...issues].sort((a, b) => rank(a) - rank(b)).forEach(d => body.appendChild(buildFindingItem(d)));
        row.append(body);
      }
      return row;
    }

    function renderToolBreakdown(result) {
      const findingsList = document.getElementById('findings-list');
      const totalIssues = result.tools.reduce((n, t) => n + (t.diagnostics || []).length, 0);
      document.getElementById('findings-count').textContent = `${totalIssues} issue${totalIssues === 1 ? '' : 's'}`;
      btnAutoFix.disabled = totalIssues === 0;

      const sorted = [...result.tools].sort((a, b) =>
        (b.diagnostics || []).length - (a.diagnostics || []).length || a.metrics.overallScore - b.metrics.overallScore);
      const visible = onlyIssuesToggle.checked ? sorted.filter(t => (t.diagnostics || []).length) : sorted;

      if (totalIssues === 0) {
        const ok = el('div', 'sheet all-clear', `All ${result.tools.length} tool definition(s) pass every check.`);
        findingsList.replaceChildren(ok, ...visible.map(buildAuditToolRow));
        return;
      }
      findingsList.replaceChildren(...visible.map(buildAuditToolRow));
    }

    function renderScorecard(result) {
      showResult(true);
      document.getElementById('score-grade').textContent = result.grade;
      document.getElementById('score-tqi').textContent = `${result.overallTQI} / 100`;

      document.getElementById('metric-strictness').textContent = `${result.averageSchemaStrictness}%`;
      document.getElementById('bar-strictness').style.width = `${result.averageSchemaStrictness}%`;

      document.getElementById('metric-density').textContent = `${result.averageSemanticDensity}%`;
      document.getElementById('bar-density').style.width = `${result.averageSemanticDensity}%`;

      document.getElementById('metric-efficiency').textContent = `${result.averageTokenEfficiency}%`;
      document.getElementById('bar-efficiency').style.width = `${result.averageTokenEfficiency}%`;

      document.getElementById('token-total').textContent = `${result.totalTokens} tok (${result.averageTokensPerTool} tok/tool)`;

      updateCostEstimate();

      renderToolBreakdown(result);
    }

    // Official Anthropic list prices, USD per 1M tokens, checked against
    // https://platform.claude.com/docs/en/about-claude/pricing on PRICES_CHECKED_ON.
    // cacheWrite = 5-minute cache write, cacheRead = cache hit. Haiku uses its <=100k-token prompt tier.
    const PRICES_CHECKED_ON = '2026-11-24';
    const PRICES_SOURCE_URL = 'https://platform.claude.com/docs/en/about-claude/pricing';
    const MODEL_PRICES = [
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', input: 8.0, cacheWrite: 10.0, cacheRead: 0.20 },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', input: 4.0, cacheWrite: 5.0, cacheRead: 0.20 },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', input: 2.0, cacheWrite: 2.5, cacheRead: 0.10 },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', input: 0.10, cacheWrite: 0.125, cacheRead: 0.01 },
    ];
    const DEFAULT_MODEL_ID = 'claude-sonnet-5-5';
    const CUSTOM_MODEL_ID = 'custom';
    const costCustomRateInput = document.getElementById('cost-custom-rate');

    function populateModelSelector() {
      const option = (value, text) => { const o = el('option', null, text); o.value = value; return o; };
      const group = el('optgroup');
      group.label = `Claude (list price, checked ${PRICES_CHECKED_ON})`;
      MODEL_PRICES.forEach(m => group.appendChild(option(m.id, `${m.label} · $${m.input.toFixed(2)}/M`)));
      modelCostSelector.replaceChildren(group, option(CUSTOM_MODEL_ID, 'Other provider · custom $/M'));
      modelCostSelector.value = DEFAULT_MODEL_ID;
      const source = document.getElementById('cost-price-source');
      const link = el('a', '', 'Anthropic pricing');
      link.href = PRICES_SOURCE_URL;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      source.replaceChildren('Prices: ', link, `, checked ${PRICES_CHECKED_ON}.`);
    }

    function selectedPricing() {
      if (modelCostSelector.value === CUSTOM_MODEL_ID) {
        const rate = Number(costCustomRateInput.value);
        return { input: Number.isFinite(rate) && rate >= 0 ? rate : 0, cacheWrite: null, cacheRead: null };
      }
      return MODEL_PRICES.find(m => m.id === modelCostSelector.value) || MODEL_PRICES[0];
    }

    const costSessionsInput = document.getElementById('cost-sessions');
    const costTurnsInput = document.getElementById('cost-turns');
    const COST_FIELD_IDS = ['cost-projection', 'cost-per-session', 'cost-cached', 'cost-tokens-turn', 'cost-tokens-session', 'cost-tokens-month'];
    const tokenFormat = new Intl.NumberFormat('en-US');
    const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

    function readPositiveInt(input, fallback, max) {
      const value = Math.floor(Number(input.value));
      return Number.isFinite(value) && value >= 1 ? Math.min(value, max) : fallback;
    }

    function formatUsd(amount) {
      if (amount === 0) return '$0.00';
      if (amount < 0.01) return '<$0.01';
      return '$' + amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function updateCostEstimate() {
      if (!currentAuditResult) {
        COST_FIELD_IDS.forEach(id => { document.getElementById(id).textContent = ''; });
        return;
      }
      const pricing = selectedPricing();
      const sessions = readPositiveInt(costSessionsInput, 1000, 100000000);
      const turns = readPositiveInt(costTurnsInput, 15, 1000);
      const report = window.McpBenchmark.estimateTokenEconomics(
        currentAuditResult.totalTokens, currentAuditResult.toolsAnalyzed, sessions, turns);
      const monthlyTokens = report.tokensPer1000Sessions;
      const perMillion = tokens => tokens / 1000000;
      const sessionCost = perMillion(report.tokensPer10TurnSession) * pricing.input;

      document.getElementById('cost-tokens-turn').textContent = tokenFormat.format(report.tokensPerTurn);
      document.getElementById('cost-tokens-session').textContent = tokenFormat.format(report.tokensPer10TurnSession);
      document.getElementById('cost-tokens-month').textContent = compactFormat.format(monthlyTokens);
      document.getElementById('cost-projection').textContent = formatUsd(perMillion(monthlyTokens) * pricing.input);
      const cachedOut = document.getElementById('cost-cached');
      if (pricing.cacheWrite === null) {
        cachedOut.textContent = 'Caching: enter provider rates';
      } else {
        const cachedSession = perMillion(report.tokensPerTurn) * (pricing.cacheWrite + (turns - 1) * pricing.cacheRead);
        cachedOut.textContent = `${formatUsd(cachedSession * sessions)} / mo with caching`;
      }
      document.getElementById('cost-per-session').textContent = `${formatUsd(sessionCost)} / session`;
    }

    populateModelSelector();
    modelCostSelector.addEventListener('change', () => {
      costCustomRateInput.classList.toggle('hidden', modelCostSelector.value !== CUSTOM_MODEL_ID);
      updateCostEstimate();
    });
    costCustomRateInput.addEventListener('input', updateCostEstimate);
    costSessionsInput.addEventListener('input', updateCostEstimate);
    costTurnsInput.addEventListener('input', updateCostEstimate);

    // Auto-Fix
    btnAutoFix.addEventListener('click', () => {
      try {
        const raw = JSON.parse(jsonInput.value);
        const tools = window.McpBenchmark.extractTools(raw);
        const { fixedTools, changeCount } = window.McpBenchmark.autoFixTools(tools);
        const fixedRaw = window.McpBenchmark.replaceTools(raw, fixedTools);
        jsonInput.value = JSON.stringify(fixedRaw, null, 2);
        runAudit();
        showToast(changeCount ? `Repaired ${changeCount} schema issue(s). Remaining findings need a human edit.` : 'Nothing auto-fixable here; the remaining findings need a human edit.', changeCount ? 'success' : 'info');
      } catch (e) {
        showToast('Invalid JSON: ' + e.message, 'error');
      }
    });

    // Format
    btnFormat.addEventListener('click', () => {
      try {
        const raw = JSON.parse(jsonInput.value);
        jsonInput.value = JSON.stringify(raw, null, 2);
        showToast('JSON formatted.');
      } catch (e) {
        showToast('Cannot format: invalid JSON syntax', 'error');
      }
    });

    // Clear
    btnClear.addEventListener('click', () => {
      jsonInput.value = '';
      setSource('Your JSON', 'pasted');
      runAudit();
      jsonInput.focus();
    });

    function badgeColorForGrade(grade) {
      switch (grade) {
        case 'A+':
        case 'A': return '10b981';
        case 'B': return '06b6d4';
        case 'C': return 'eab308';
        case 'D': return 'f97316';
        default: return 'f43f5e';
      }
    }

    // Copy Badge
    btnCopyBadge.addEventListener('click', async () => {
      if (!currentAuditResult) { showToast('Run an audit first', 'info'); return; }
      const grade = currentAuditResult.grade;
      const tqi = currentAuditResult.overallTQI;
      const badgeMd = `[![MCP Quality](https://img.shields.io/badge/MCP%20Quality-${encodeURIComponent(grade)}%20(${tqi}%2F100)-${badgeColorForGrade(grade)}?style=flat)](${REPO_URL})`;
      if (await copyText(badgeMd)) showToast('Markdown badge copied to clipboard.');
    });

    function sarifLevel(severity) {
      if (severity === 'critical' || severity === 'high') return 'error';
      if (severity === 'info') return 'note';
      return 'warning';
    }

    function buildSarif(result) {
      const rules = new Map();
      const results = [];
      result.tools.forEach(t => {
        (t.diagnostics || []).forEach(d => {
          if (!rules.has(d.code)) {
            rules.set(d.code, { id: d.code, shortDescription: { text: d.message } });
          }
          results.push({
            ruleId: d.code,
            level: sarifLevel(d.severity),
            message: { text: `[${t.toolName}] ${d.message}` },
            locations: [{
              logicalLocations: [{ name: t.toolName, fullyQualifiedName: `${t.toolName}${d.path || ''}` }]
            }]
          });
        });
      });
      return {
        $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
        version: '2.1.0',
        runs: [{
          tool: { driver: { name: 'mcp-benchmark', version: SITE_VERSION, informationUri: REPO_URL, rules: [...rules.values()] } },
          results
        }]
      };
    }

    // Export SARIF
    btnExportSarif.addEventListener('click', () => {
      if (!currentAuditResult) { showToast('Run an audit first', 'info'); return; }
      const sarif = buildSarif(currentAuditResult);
      const blob = new Blob([JSON.stringify(sarif, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mcp-benchmark.sarif';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('SARIF report downloaded.');
    });

    jsonInput.addEventListener('input', () => {
      if (currentSource.kind !== 'pasted') setSource('Your JSON', 'pasted');
      scheduleAutoAudit();
    });
    onlyIssuesToggle.addEventListener('change', () => { if (currentAuditResult) renderToolBreakdown(currentAuditResult); });
    document.getElementById('btn-paste').addEventListener('click', () => {
      editorDrawer.open = true;
      jsonInput.select();
      jsonInput.focus();
    });

    // Upload + drag and drop
    const fileInput = document.getElementById('file-input');
    const auditSource = document.getElementById('audit-source');
    const dropOverlay = document.getElementById('drop-overlay');

    async function loadFile(file) {
      if (!file) return;
      if (file.size > MAX_UPLOAD_BYTES) {
        showToast(`${file.name} is larger than 2 MB.`, 'error');
        return;
      }
      try {
        loadJsonText(await file.text(), file.name, 'file');
      } catch (err) {
        showToast(`Could not read ${file.name}: ${err.message}`, 'error');
      }
    }

    document.getElementById('btn-upload').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => { loadFile(fileInput.files[0]); fileInput.value = ''; });
    let dragDepth = 0;
    auditSource.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth += 1; dropOverlay.classList.remove('hidden'); });
    auditSource.addEventListener('dragover', (e) => e.preventDefault());
    auditSource.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropOverlay.classList.add('hidden'); });
    auditSource.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      loadFile(e.dataTransfer.files[0]);
    });

    // --- registry loader (run by test/site-assets.test.js) ---
    // ecosystem-data.js is about 30 MB: request it once, on first use; a failure can be retried.
    function createRegistryLoader(doc, win) {
      let pending = null;
      return function loadRegistry() {
        if (win.ECOSYSTEM_DATA) return Promise.resolve(win.ECOSYSTEM_DATA);
        if (!pending) {
          pending = new Promise((resolve, reject) => {
            const script = doc.createElement('script');
            const fail = () => { script.remove(); pending = null; reject(new Error('The registry list did not load.')); };
            script.src = 'ecosystem-data.js';
            script.onload = () => (win.ECOSYSTEM_DATA ? resolve(win.ECOSYSTEM_DATA) : fail());
            script.onerror = fail;
            doc.head.appendChild(script);
          });
        }
        return pending;
      };
    }
    // --- end registry loader ---

    const loadRegistry = createRegistryLoader(document, window);
    let registryState = 'idle'; // idle | loading | error | ready

    function buildRetryButton(focusAfter) {
      const button = el('button', 'btn', 'Retry loading');
      button.type = 'button';
      button.addEventListener('click', () => {
        document.getElementById(focusAfter).focus();
        ensureRegistry();
      });
      return button;
    }

    function setRegistryState(state) {
      registryState = state;
      const status = document.getElementById('registry-status');
      if (state === 'loading') status.replaceChildren('Loading the registry list…');
      else if (state === 'error') status.replaceChildren('The registry list did not load.', buildRetryButton('audit-search'));
      else status.replaceChildren();

      if (state === 'ready') {
        renderLeaderboardHeader();
        renderLeaderboardSummary();
        if (document.activeElement === auditSearch) renderSearchResults();
      }
      renderLeaderboard(currentSearchText());
    }

    function ensureRegistry() {
      if (registryState === 'loading' || registryState === 'ready') return;
      setRegistryState('loading');
      loadRegistry().then(() => setRegistryState('ready'), () => setRegistryState('error'));
    }

    // Registry search (combobox)
    const auditSearch = document.getElementById('audit-search');
    const auditResults = document.getElementById('audit-search-results');
    const MAX_SEARCH_RESULTS = 8;
    let searchMatches = [];
    let activeMatch = -1;

    function findServers(query) {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const list = window.ECOSYSTEM_DATA || [];
      const scored = [];
      for (const server of list) {
        const name = `${server.title || ''} ${server.name}`.toLowerCase();
        const toolHit = (server.tools || []).some(t => String(t.name || t).toLowerCase().includes(q));
        if (name.includes(q)) scored.push([name.startsWith(q) ? 0 : 1, server]);
        else if (toolHit) scored.push([2, server]);
      }
      return scored.sort((a, b) => a[0] - b[0] || b[1].tqi - a[1].tqi).slice(0, MAX_SEARCH_RESULTS).map(([, s]) => s);
    }

    function closeSearchResults() {
      auditResults.classList.add('hidden');
      auditSearch.setAttribute('aria-expanded', 'false');
      auditSearch.removeAttribute('aria-activedescendant');
      activeMatch = -1;
    }

    function highlightMatch(index) {
      activeMatch = index;
      [...auditResults.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
      const active = auditResults.children[index];
      if (active) {
        auditSearch.setAttribute('aria-activedescendant', active.id);
        active.scrollIntoView({ block: 'nearest' });
      }
    }

    function chooseServer(server) {
      closeSearchResults();
      auditSearch.value = '';
      loadServerToAuditor(server);
    }

    function renderSearchResults() {
      // Until the list arrives the status line under the field says why there are no matches.
      if (registryState !== 'ready' || !auditSearch.value.trim()) {
        searchMatches = [];
        closeSearchResults();
        return;
      }
      searchMatches = findServers(auditSearch.value);
      if (!searchMatches.length) {
        auditResults.replaceChildren(el('li', '', 'No registry server matches. Try a tool name, or upload your own JSON.'));
      } else {
        auditResults.replaceChildren(...searchMatches.map((server, i) => {
          const li = el('li');
          li.id = `audit-match-${i}`;
          li.setAttribute('role', 'option');
          li.setAttribute('aria-selected', 'false');
          const left = el('span');
          left.append(el('span', 'match-name', server.title || server.name), el('span', 'match-meta', `${server.name} · ${server.toolsCount} tools`));
          li.append(left, el('span', 'match-grade', `${server.grade} · ${server.tqi}`));
          li.addEventListener('mousedown', (e) => { e.preventDefault(); chooseServer(server); });
          return li;
        }));
      }
      auditResults.classList.remove('hidden');
      auditSearch.setAttribute('aria-expanded', 'true');
      activeMatch = -1;
    }

    auditSearch.addEventListener('focus', () => { ensureRegistry(); renderSearchResults(); });
    auditSearch.addEventListener('input', () => { ensureRegistry(); renderSearchResults(); });
    auditSearch.addEventListener('blur', () => setTimeout(closeSearchResults, 100));
    auditSearch.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && searchMatches.length) { e.preventDefault(); highlightMatch((activeMatch + 1) % searchMatches.length); }
      else if (e.key === 'ArrowUp' && searchMatches.length) { e.preventDefault(); highlightMatch((activeMatch - 1 + searchMatches.length) % searchMatches.length); }
      else if (e.key === 'Enter' && searchMatches.length) { e.preventDefault(); chooseServer(searchMatches[Math.max(activeMatch, 0)]); }
      else if (e.key === 'Escape') { closeSearchResults(); }
    });

    // Leaderboard State & Pagination
    let activeCategory = 'all';
    let currentSortColumn = 'rank';
    let currentSortAsc = true;
    let currentPage = 1;
    const PAGE_SIZE = 50;
    const LEADERBOARD_COLUMNS = 10;

    function currentSearchText() {
      return document.getElementById('leaderboard-search').value;
    }

    function selectCategory(cat) {
      activeCategory = cat;
      currentPage = 1;
      const select = document.getElementById('category-select');
      if (select) select.value = cat;

      document.querySelectorAll('#category-filters button').forEach(b => {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-cat') === cat));
      });
      renderLeaderboard(currentSearchText());
    }

    function renderLeaderboardHeader() {
      const list = window.ECOSYSTEM_DATA || [];
      const sync = window.ECOSYSTEM_SYNC && window.ECOSYSTEM_SYNC.lastSync;
      const summary = document.getElementById('leaderboard-summary');
      summary.replaceChildren();
      summary.append(`${formatCount(list.length)} remote servers with live `, el('code', '', 'tools/list'), ' data from the official MCP Registry.');
      if (sync) summary.append(` Snapshot of ${String(sync).slice(0, 10)}. `);
      const report = el('a', '', 'Read the report');
      report.href = `${REPO_URL}/blob/main/reports/2026-12-mcp-tool-definitions.md`;
      summary.append(report);
    }

    function renderLeaderboardSummary() {
      const list = window.ECOSYSTEM_DATA || [];
      const counts = new Map();
      list.forEach(item => counts.set(item.category, (counts.get(item.category) || 0) + 1));
      const byCount = [...counts.entries()].sort((a, b) => b[1] - a[1]);

      // 1. Populate Dropdown Selector
      const select = document.getElementById('category-select');
      const option = (value, text) => { const o = el('option', null, text); o.value = value; return o; };
      select.replaceChildren(option('all', `All categories (${formatCount(list.length)})`), ...byCount.map(([cat, count]) => option(cat, `${cat} (${formatCount(count)})`)));
      select.value = activeCategory;
      select.onchange = (e) => selectCategory(e.target.value);

      // 2. Populate the category filter bar
      document.getElementById('category-filters').replaceChildren(...[['all', list.length], ...byCount].map(([cat, count]) => {
        const btn = el('button', '', `${cat === 'all' ? 'All' : cat} (${formatCount(count)})`);
        btn.type = 'button';
        btn.setAttribute('data-cat', cat);
        btn.setAttribute('aria-pressed', String(cat === activeCategory));
        btn.addEventListener('click', () => selectCategory(cat));
        return btn;
      }));
    }

    function sortLeaderboard(col) {
      if (currentSortColumn === col) {
        currentSortAsc = !currentSortAsc;
      } else {
        currentSortColumn = col;
        currentSortAsc = (col === 'name' || col === 'category') ? true : false;
      }
      renderLeaderboard(currentSearchText());
    }

    function updateSortIndicators() {
      document.querySelectorAll('th[data-sort]').forEach(th => {
        const isActive = th.getAttribute('data-sort') === currentSortColumn;
        th.setAttribute('aria-sort', isActive ? (currentSortAsc ? 'ascending' : 'descending') : 'none');
      });
    }

    function buildLeaderboardRow(r) {
      const row = el('tr');
      const cell = (label, child) => {
        const td = el('td');
        if (label) td.dataset.label = label;
        td.append(child);
        row.appendChild(td);
        return td;
      };

      cell('Rank', String(r.rank));

      // Server Info
      const titleBtn = el('button', 'server-name', r.title || r.name);
      titleBtn.type = 'button';
      titleBtn.addEventListener('click', () => openServerModal(r));
      cell(null, titleBtn).append(el('span', 'server-meta', `${r.name} · ${r.toolsCount} tools`));

      const catBtn = el('button', 'server-category', r.category || 'Other');
      catBtn.type = 'button';
      catBtn.title = `Filter by ${r.category || 'Other'}`;
      catBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectCategory(r.category || 'Other');
      });
      cell('Category', catBtn);

      cell('Grade', el('span', 'stamp mini', r.grade));
      cell('TQI', `${r.tqi}/100`);
      cell('Strictness', `${r.strictness}%`);
      cell('Density', `${r.density}%`);
      cell('Efficiency', `${r.efficiency}%`);
      cell('Tokens/tool', `${r.tokensPerTool} tok`);

      // Actions
      const button = el('button', 'btn', 'Inspect');
      button.type = 'button';
      button.append(el('span', 'sr-only', ` ${r.title || r.name}`));
      button.addEventListener('click', () => openServerModal(r));
      cell(null, button);

      return row;
    }

    // One full-width row for the loading, error and empty states.
    function leaderboardStateRow(...content) {
      const row = el('tr');
      const cell = el('td', 'state');
      cell.colSpan = LEADERBOARD_COLUMNS;
      cell.append(...content);
      row.appendChild(cell);
      return row;
    }

    function renderLeaderboard(filterText = '') {
      const tbody = document.getElementById('leaderboard-body');
      tbody.replaceChildren();

      if (registryState !== 'ready') {
        tbody.appendChild(registryState === 'error'
          ? leaderboardStateRow('The registry list did not load.', buildRetryButton('leaderboard-search'))
          : leaderboardStateRow('Loading the registry list…'));
        ['filtered-server-count', 'page-info'].forEach(id => { document.getElementById(id).textContent = ''; });
        currentPage = 1;
        renderPaginationControls(1);
        return;
      }

      const list = (window.ECOSYSTEM_DATA || []).map((item, idx) => ({ ...item, rank: idx + 1 }));
      const query = filterText.toLowerCase().trim();

      let filtered = list.filter(item => {
        const matchesCategory = activeCategory === 'all' || item.category === activeCategory;
        const toolNames = (item.tools || []).map(t => t.name).join(' ');
        const haystack = `${item.name} ${item.title || ''} ${item.category} ${item.slug} ${toolNames}`.toLowerCase();
        return matchesCategory && (!query || haystack.includes(query));
      });

      // Sorting
      filtered.sort((a, b) => {
        let valA = a[currentSortColumn];
        let valB = b[currentSortColumn];
        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();
        if (valA < valB) return currentSortAsc ? -1 : 1;
        if (valA > valB) return currentSortAsc ? 1 : -1;
        return 0;
      });
      updateSortIndicators();

      const totalItems = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
      if (currentPage > totalPages) currentPage = totalPages;
      if (currentPage < 1) currentPage = 1;

      document.getElementById('filtered-server-count').textContent = `Showing ${formatCount(totalItems)} servers`;
      document.getElementById('page-info').textContent = totalItems === 0
        ? 'No servers to show'
        : `Showing ${formatCount(Math.min((currentPage - 1) * PAGE_SIZE + 1, totalItems))} - ${formatCount(Math.min(currentPage * PAGE_SIZE, totalItems))} of ${formatCount(totalItems)} servers`;

      if (totalItems === 0) {
        tbody.appendChild(leaderboardStateRow('No servers match your filters.'));
      } else {
        const startIdx = (currentPage - 1) * PAGE_SIZE;
        filtered.slice(startIdx, startIdx + PAGE_SIZE).forEach(r => tbody.appendChild(buildLeaderboardRow(r)));
      }

      renderPaginationControls(totalPages);
    }

    function renderPaginationControls(totalPages) {
      const prevBtn = document.getElementById('btn-prev-page');
      const nextBtn = document.getElementById('btn-next-page');
      const container = document.getElementById('page-buttons');
      container.replaceChildren();

      prevBtn.disabled = currentPage <= 1;
      nextBtn.disabled = currentPage >= totalPages;

      prevBtn.onclick = () => { if (currentPage > 1) { currentPage--; renderLeaderboard(currentSearchText()); } };
      nextBtn.onclick = () => { if (currentPage < totalPages) { currentPage++; renderLeaderboard(currentSearchText()); } };

      const maxButtons = 5;
      let start = Math.max(1, currentPage - 2);
      let end = Math.min(totalPages, start + maxButtons - 1);
      if (end - start < maxButtons - 1) start = Math.max(1, end - maxButtons + 1);

      for (let p = start; p <= end; p++) {
        const btn = el('button', 'page-button', p);
        btn.type = 'button';
        btn.setAttribute('aria-label', `Page ${p}`);
        if (p === currentPage) btn.setAttribute('aria-current', 'page');
        btn.onclick = () => { currentPage = p; renderLeaderboard(currentSearchText()); };
        container.appendChild(btn);
      }
    }

    // Modal Inspection
    let activeModalServer = null;
    let modalOpener = null;
    const serverModal = document.getElementById('server-modal');

    function isModalOpen() {
      return !serverModal.classList.contains('hidden');
    }

    function safeHttpsUrl(value) {
      try {
        const u = new URL(String(value));
        return u.protocol === 'https:' ? u.href : null;
      } catch (err) {
        return null;
      }
    }

    function buildToolRow(t) {
      const item = el('li');
      const left = el('span');
      left.append(
        el('span', 'match-name', t.name),
        el('span', 'match-meta', `Individual tool score: ${t.score ?? 'n/a'}/100`)
      );
      item.append(left, el('span', 'tool-tokens', `${t.tokens} tok`));
      return item;
    }

    function openServerModal(server) {
      activeModalServer = server;
      modalOpener = document.activeElement;
      document.getElementById('modal-server-title').textContent = server.title || server.name;
      document.getElementById('modal-server-name').textContent = `${server.name} · ${server.category}`;
      document.getElementById('modal-server-grade').textContent = server.grade;
      document.getElementById('modal-tqi').textContent = `${server.tqi}/100`;
      document.getElementById('modal-strictness').textContent = `${server.strictness}%`;
      document.getElementById('modal-density').textContent = `${server.density}%`;
      document.getElementById('modal-tokens').textContent = `${server.tokensPerTool} tok/tool`;

      const repoLink = document.getElementById('modal-repo-link');
      const safeRepo = server.repository ? safeHttpsUrl(server.repository) : null;
      if (safeRepo) {
        repoLink.href = safeRepo;
        repoLink.classList.remove('hidden');
      } else {
        repoLink.removeAttribute('href');
        repoLink.classList.add('hidden');
      }

      const toolsList = document.getElementById('modal-tools-list');
      toolsList.replaceChildren();
      const tools = server.tools || [];
      document.getElementById('modal-tools-count').textContent = `${tools.length} tool(s)`;
      tools.forEach(t => toolsList.appendChild(buildToolRow(t)));

      document.getElementById('modal-btn-audit').onclick = async () => {
        closeServerModal(false);
        if (await loadServerToAuditor(server)) {
          document.getElementById('result').scrollIntoView({ behavior: motionReduced() ? 'auto' : 'smooth' });
        }
      };

      serverModal.classList.remove('hidden');
      document.getElementById('modal-close-btn').focus();
    }

    function closeServerModal(restoreFocus = true) {
      serverModal.classList.add('hidden');
      if (restoreFocus && modalOpener && typeof modalOpener.focus === 'function' && document.contains(modalOpener)) {
        modalOpener.focus();
      }
      modalOpener = null;
    }

    function trapModalFocus(e) {
      const focusable = Array.from(serverModal.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(n => n.offsetParent !== null);
      if (focusable.length === 0) { e.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !serverModal.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !serverModal.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }

    async function loadServerToAuditor(server) {
      sourceStatus.textContent = `Loading ${server.title || server.name} from the registry…`;
      try {
        const url = `https://raw.githubusercontent.com/yunusarda-sudo/mcp-benchmark/main/registry/servers/${encodeURIComponent(server.slug)}.json`;
        const options = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(10000) } : {};
        const res = await fetch(url, options);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !Array.isArray(data.tools)) throw new Error('response has no tools array');
        switchTab('auditor');
        const tools = window.McpBenchmark.normalizeRegistryTools(data.tools);
        loadJsonText(JSON.stringify(tools, null, 2), server.title || server.name, 'registry');
        showToast(`Loaded ${data.tools.length} tool(s) from ${server.name}.`);
        return true;
      } catch (err) {
        const reason = err && err.name === 'TimeoutError' ? 'request timed out' : (err && err.message ? err.message : 'unknown error');
        showToast(`Could not load full tool definitions for ${server.name}: ${reason}`, 'error');
        const kept = currentAuditResult ? ' The previous result is still shown.' : '';
        sourceStatus.textContent = `Could not load ${server.title || server.name}.${kept}`;
        return false;
      }
    }

    // Leaderboard Search Input
    const searchInput = document.getElementById('leaderboard-search');
    const clearSearchBtn = document.getElementById('btn-clear-search');
    let searchDebounce = null;

    searchInput.addEventListener('input', (e) => {
      clearTimeout(searchDebounce);
      clearSearchBtn.classList.toggle('hidden', !e.target.value);
      searchDebounce = setTimeout(() => {
        currentPage = 1;
        renderLeaderboard(e.target.value);
      }, 150);
    });

    clearSearchBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearSearchBtn.classList.add('hidden');
      currentPage = 1;
      renderLeaderboard();
    });

    // Close modal on escape or backdrop click; keep Tab inside while open
    document.getElementById('modal-close-btn').addEventListener('click', () => closeServerModal());
    serverModal.addEventListener('click', (e) => {
      if (e.target.id === 'server-modal') closeServerModal();
    });
    window.addEventListener('keydown', (e) => {
      if (!isModalOpen()) return;
      if (e.key === 'Escape') closeServerModal();
      else if (e.key === 'Tab') trapModalFocus(e);
    });

    // Rules Catalog
    const RULES_LIST = window.McpBenchmark.RULES || [];

    function renderRules() {
      document.getElementById('rules-container').replaceChildren(...RULES_LIST.map(rule => {
        const severity = SEVERITY_ORDER.includes(rule.severity) ? rule.severity : 'warning';
        const item = el('li');
        item.append(
          el('code', '', rule.id),
          el('span', `severity ${severity}`, rule.severity),
          el('p', '', rule.desc),
          el('span', 'domain', rule.category)
        );
        return item;
      }));
    }

    function applyDynamicCounts() {
      document.getElementById('site-version-pill').textContent = `v${SITE_VERSION}`;
      document.getElementById('site-version-npm').textContent = `v${SITE_VERSION}`;
      const rulesCount = String(RULES_LIST.length);
      document.querySelectorAll('[data-rules-count]').forEach(n => { n.textContent = rulesCount; });
    }

    // Marked-up example: leader lines, highlight on hover or focus, before and after toggle.
    const exampleBefore = document.getElementById('doc-before');
    const exampleAfter = document.getElementById('doc-after');
    const leaders = exampleBefore.querySelector('.leaders');

    // Thin red lines from each mark to its margin note (wide screens only).
    function drawLeaders() {
      leaders.replaceChildren();
      if (exampleBefore.hidden || getComputedStyle(leaders).display === 'none') return;
      const box = exampleBefore.getBoundingClientRect();
      if (!box.width) return;
      const svg = (name, attributes) => {
        const node = document.createElementNS('http://www.w3.org/2000/svg', name);
        Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
        return node;
      };
      exampleBefore.querySelectorAll('.note').forEach(note => {
        const t = document.getElementById(note.dataset.to).getBoundingClientRect();
        const n = note.getBoundingClientRect();
        const x0 = t.right - box.left + 6;
        const y0 = (note.dataset.at === 'first' ? t.top + 15 : t.top + t.height / 2) - box.top;
        const x1 = n.left - box.left - 4;
        const y1 = n.top - box.top + 12;
        const elbow = Math.max(x0, x1 - 40);
        leaders.append(
          svg('path', { d: `M${x0} ${y0} H${elbow} L${x1 - 8} ${y1} H${x1}` }),
          svg('circle', { cx: x0, cy: y0, r: 2.5 })
        );
      });
    }

    function initExample() {
      new ResizeObserver(drawLeaders).observe(exampleBefore);
      document.fonts.ready.then(drawLeaders);

      exampleBefore.querySelectorAll('.note').forEach(note => {
        const lines = exampleBefore.querySelectorAll(`.l[data-m~="${note.dataset.m}"]`);
        const set = on => lines.forEach(l => l.classList.toggle('hl', on));
        ['mouseenter', 'focus'].forEach(type => note.addEventListener(type, () => set(true)));
        ['mouseleave', 'blur'].forEach(type => note.addEventListener(type, () => set(false)));
      });

      const toggle = document.getElementById('toggle');
      toggle.addEventListener('click', () => {
        const showClean = exampleAfter.hidden;
        const swap = () => {
          exampleBefore.hidden = document.getElementById('score-before').hidden = showClean;
          exampleAfter.hidden = document.getElementById('score-after').hidden = !showClean;
          toggle.textContent = showClean ? 'Show the marked-up version' : 'Show the corrected version';
          document.getElementById('announce').textContent = showClean
            ? 'Corrected version shown. 181 tokens, down from 231. Grade A+, no findings.'
            : 'Marked-up version shown. 231 tokens. Grade C, 6 findings.';
          drawLeaders();
        };
        if (document.startViewTransition && !motionReduced()) document.startViewTransition(swap);
        else swap();
      });
    }

    // Init Page. The registry list is not loaded here; see ensureRegistry().
    document.querySelectorAll('[data-goto]').forEach(btn => btn.addEventListener('click', () => switchTab(btn.getAttribute('data-goto'))));
    TABS.forEach(t => document.getElementById(`nav-${t}`).addEventListener('click', () => switchTab(t)));
    document.querySelector('[role="tablist"]').addEventListener('keydown', onTabKeydown);
    document.querySelectorAll('[data-copy]').forEach(btn => btn.addEventListener('click', () => copySnippet(btn, btn.dataset.copy)));
    document.getElementById('btn-copy-cli').addEventListener('click', (e) => copySnippet(e.currentTarget, 'cli-command'));
    document.querySelectorAll('th[data-sort] button').forEach(btn => {
      btn.addEventListener('click', () => sortLeaderboard(btn.closest('th').getAttribute('data-sort')));
    });
    applyDynamicCounts();
    initExample();
    renderPresetChips();
    loadPreset('betterstack');
