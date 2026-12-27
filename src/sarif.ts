import { VERSION } from './version.js';
import { DiagnosticSeverity, ServerBenchmarkResult } from './types.js';
import { getRuleById } from './rules/index.js';
import { escapeText } from './safeText.js';

const GENERIC_HELP = 'See the suggestion in each result.';

/** SARIF messages render `[text](url)` as a link, so untrusted text may not form one. */
function sarifText(text: string): string {
  return escapeText(text).replace(/\]\(/g, '] (');
}

function severityToSarifLevel(severity: DiagnosticSeverity): 'error' | 'warning' | 'note' {
  switch (severity) {
    case 'critical':
    case 'high':
      return 'error';
    case 'warning':
      return 'warning';
    case 'info':
    default:
      return 'note';
  }
}

export function generateSarifReport(
  results: ServerBenchmarkResult[],
  sourceUri: string = 'mcp-tools.json'
): string {
  const rulesMap = new Map<string, {
    id: string;
    name: string;
    shortDescription: { text: string };
    fullDescription?: { text: string };
    help?: { text: string; markdown: string };
    helpUri?: string;
  }>();
  const sarifResults: Array<{
    ruleId: string;
    level: 'error' | 'warning' | 'note';
    message: { text: string };
    locations: Array<{
      physicalLocation: {
        artifactLocation: { uri: string };
      };
      logicalLocations?: Array<{
        name: string;
        kind: string;
      }>;
    }>;
  }> = [];

  for (const server of results) {
    for (const tool of server.tools) {
      if (!tool.diagnostics) continue;
      for (const diag of tool.diagnostics) {
        if (!rulesMap.has(diag.code)) {
          const ruleDef = getRuleById(diag.code);
          rulesMap.set(diag.code, {
            id: diag.code,
            name: (ruleDef?.name || diag.code).replace(/[.-]/g, '_'),
            shortDescription: { text: ruleDef?.name || sarifText(diag.message) },
            fullDescription: { text: ruleDef?.description || sarifText(diag.message) },
            // Shared by every result of the rule and rendered as Markdown, so never a finding's own text.
            help: {
              text: ruleDef?.suggestion ?? GENERIC_HELP,
              markdown: `**Recommendation:** ${ruleDef?.suggestion ?? GENERIC_HELP}`,
            },
            helpUri: 'https://github.com/yunusarda-sudo/mcp-benchmark#rules',
          });
        }

        sarifResults.push({
          ruleId: diag.code,
          level: severityToSarifLevel(diag.severity),
          message: {
            text: sarifText(`[${tool.toolName}] ${diag.message}. Suggestion: ${diag.suggestion}`),
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: escapeText(sourceUri),
                },
              },
              logicalLocations: [
                {
                  name: sarifText(`${server.serverName}/${tool.toolName}${diag.path ? ' ' + diag.path : ''}`),
                  kind: 'function',
                },
              ],
            },
          ],
        });
      }
    }
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'mcp-benchmark',
            version: VERSION,
            informationUri: 'https://github.com/yunusarda-sudo/mcp-benchmark',
            rules: Array.from(rulesMap.values()),
          },
        },
        results: sarifResults,
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}
