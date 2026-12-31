import { escapeText } from './safeText.js';
import { explainGrade } from './scoringV2.js';
// Tool names, paths and messages come from the server under test, and GitHub renders the comment.
/** Plain text: Markdown, HTML and mentions are shown, not rendered. */
function escapeMarkdown(text) {
    return escapeText(text.replace(/\s+/g, ' '))
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        // A zero width space stops GitHub from linking URLs, references and mentions.
        .replace(/(?<=:)(?=\/\/)|(?<=www)(?=\.)|(?<=#|GH-)(?=\d)/gi, '&#8203;')
        .replace(/@/g, '&#64;&#8203;')
        .replace(/[\\|`*_~[\]]/g, '\\$&');
}
/** Text for a code span, where only a backtick or a line break could end the span. */
function code(text) {
    return escapeText(text.replace(/\s+/g, ' ')).replace(/`/g, "'");
}
/**
 * Formats a clean, high-signal GitHub Pull Request comment markdown
 * comparing candidate changes against baseline.
 */
export function formatPrComment(comparison, candidateBenchmark, baselineBenchmark) {
    const baseScore = baselineBenchmark ? baselineBenchmark.overallTQI : '—';
    const candScore = candidateBenchmark.overallTQI;
    const scoreDiff = baselineBenchmark ? candScore - baselineBenchmark.overallTQI : 0;
    const scoreSign = scoreDiff > 0 ? `+${scoreDiff} 🟢` : scoreDiff < 0 ? `${scoreDiff} 🔴` : '0 ⚪';
    const baseTokens = baselineBenchmark ? `${baselineBenchmark.totalTokens} tok` : '—';
    const candTokens = `${candidateBenchmark.totalTokens} tok`;
    const tokenDiff = baselineBenchmark ? candidateBenchmark.totalTokens - baselineBenchmark.totalTokens : 0;
    const tokenSign = tokenDiff < 0 ? `${tokenDiff} tok ⚡` : tokenDiff > 0 ? `+${tokenDiff} tok ⚠️` : '0 tok';
    const breakingCount = comparison.breakingChanges.length;
    const breakingBadge = breakingCount === 0 ? '0 ✅' : `${breakingCount} 🚨 BREAKING`;
    let md = '## 📊 Model Context Protocol (MCP) Tool Benchmark — PR Summary\n\n';
    md += '| Metric | Baseline | Candidate | Change |\n';
    md += '|:---|:---:|:---:|:---:|\n';
    md += `| **Overall TQI Score** | ${baseScore} | **${candScore}/100** (\`${candidateBenchmark.grade}\`) | ${scoreSign} |\n`;
    md += `| **Context Token Footprint** | ${baseTokens} | **${candTokens}** | ${tokenSign} |\n`;
    md += `| **Total Tools Count** | ${baselineBenchmark ? baselineBenchmark.toolsAnalyzed : '—'} | ${candidateBenchmark.toolsAnalyzed} | ${comparison.addedTools.length - comparison.removedTools.length >= 0 ? '+' : ''}${comparison.addedTools.length - comparison.removedTools.length} |\n`;
    md += `| **Breaking Changes** | — | — | **${breakingBadge}** |\n\n`;
    if (candidateBenchmark.scoring === 'v2') {
        md += `### Why this grade (scoring v2)\n\n${explainGrade(candidateBenchmark).map(line => `* ${line}`).join('\n')}\n\n`;
    }
    if (breakingCount > 0) {
        md += '### 🚨 Breaking Changes Detected\n\n';
        for (const change of comparison.breakingChanges) {
            if (change.kind === 'tool-removed') {
                md += `* ❌ **Tool Removed:** \`${code(change.toolName)}\` was deleted from the catalog.\n`;
            }
            else if (change.kind === 'required-input-added') {
                md += `* ⚠️ **Required Input Added:** \`${code(change.toolName)}\` now requires \`${code(change.property)}\`.\n`;
            }
        }
        md += '\n';
    }
    md += '### 📦 Catalog Evolution\n\n';
    md += `* **Added Tools:** ${comparison.addedTools.length > 0 ? comparison.addedTools.map(t => `\`${code(t)}\``).join(', ') : '_None_'}\n`;
    md += `* **Removed Tools:** ${comparison.removedTools.length > 0 ? comparison.removedTools.map(t => `\`${code(t)}\``).join(', ') : '_None_'}\n`;
    md += `* **Modified Tools:** ${comparison.changedTools.length > 0 ? comparison.changedTools.map(t => `\`${code(t.toolName)}\` (${escapeMarkdown(t.fields.join(', '))})`).join(', ') : '_None_'}\n\n`;
    if (comparison.newDiagnostics.length > 0 || comparison.resolvedDiagnostics.length > 0) {
        md += '<details>\n<summary><b>🔍 View Diagnostic Changes (Click to expand)</b></summary>\n<br>\n\n';
        if (comparison.newDiagnostics.length > 0) {
            md += '#### ⚠️ New Findings\n\n';
            for (const diag of comparison.newDiagnostics) {
                md += `* **[${diag.severity.toUpperCase()}]** \`${code(diag.toolName)}\` (${escapeMarkdown(diag.path || '/')}): ${escapeMarkdown(diag.message)}. _Suggestion: ${escapeMarkdown(diag.suggestion)}_\n`;
            }
            md += '\n';
        }
        if (comparison.resolvedDiagnostics.length > 0) {
            md += '#### ✅ Resolved Findings\n\n';
            for (const diag of comparison.resolvedDiagnostics) {
                md += `* ~**[${diag.severity.toUpperCase()}]** \`${code(diag.toolName)}\` (${escapeMarkdown(diag.path || '/')}): ${escapeMarkdown(diag.message)}~\n`;
            }
            md += '\n';
        }
        md += '</details>\n\n';
    }
    md += '> _Generated by [mcp-benchmark](https://github.com/yunusarda-sudo/mcp-benchmark) — Deterministic quality benchmark & linter for MCP tools._\n';
    return md;
}
