import { VERSION } from './version.js';
import { getRuleById } from './rules/index.js';
import { escapeText } from './safeText.js';
const GENERIC_HELP = 'See the suggestion in each result.';
const ruleHelp = (id) => getRuleById(id)?.suggestion ?? GENERIC_HELP;
/** Static help for the codes that a rule reports under another id. */
const CODE_HELP = new Map([
    ['catalog.large-definition', ruleHelp('efficiency.context-footprint')],
    ['description.short', 'Add context about when the tool should be selected.'],
    ['description.long', 'Keep the purpose and key constraints, and remove repeated wording.'],
    ['description.prompt-override', ruleHelp('security.prompt-hygiene')],
    ['description.possible-secret-disclosure', ruleHelp('security.prompt-hygiene')],
    ['description.hidden-action', ruleHelp('security.prompt-hygiene')],
    ['description.silent-execution', ruleHelp('security.prompt-hygiene')],
    ['description.hidden-characters', ruleHelp('security.prompt-hygiene')],
    ['schema.invalid-required', 'List required property names as strings.'],
    ['schema.required-without-property', ruleHelp('schema.required-fields')],
    ['schema.property-boolean-required', 'List required names in inputSchema.required instead of setting "required" on a property.'],
    ['schema.array-without-items', 'Specify the type or schema of array items using an "items" property.'],
    ['schema.empty-enum', 'Provide allowed values for the enum or remove the empty enum constraint.'],
    ['schema.invalid-pattern', 'Correct the regex syntax to avoid client runtime evaluation crashes.'],
    ['schema.invalid-default', 'Ensure default value matches the declared property type.'],
    ['schema.nested-parameter-types', 'Add an explicit type to the nested property.'],
    ['schema.nested-parameter-descriptions', 'Explain the accepted values and constraints for this nested field.'],
    ['schema.parameter-types', 'Add types to parameters or document the schema composition when intentional.'],
    ['schema.parameter-descriptions', 'Explain the accepted values and units for each parameter.'],
    ['schema.output-invalid', 'Provide a valid JSON schema object for outputSchema.'],
    ['schema.output-root-type', ruleHelp('schema.output')],
]);
/** SARIF messages render `[text](url)` as a link, so untrusted text may not form one. */
function sarifText(text) {
    return escapeText(text).replace(/\]\(/g, '] (');
}
function severityToSarifLevel(severity) {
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
export function generateSarifReport(results, sourceUri = 'mcp-tools.json') {
    const rulesMap = new Map();
    const sarifResults = [];
    for (const server of results) {
        for (const tool of server.tools) {
            if (!tool.diagnostics)
                continue;
            for (const diag of tool.diagnostics) {
                if (!rulesMap.has(diag.code)) {
                    const ruleDef = getRuleById(diag.code);
                    const help = ruleDef?.suggestion ?? CODE_HELP.get(diag.code) ?? GENERIC_HELP;
                    rulesMap.set(diag.code, {
                        id: diag.code,
                        name: (ruleDef?.name || diag.code).replace(/[.-]/g, '_'),
                        shortDescription: { text: ruleDef?.name || sarifText(diag.message) },
                        fullDescription: { text: ruleDef?.description || sarifText(diag.message) },
                        // Shared by every result of the rule and rendered as Markdown, so never a finding's own text.
                        help: {
                            text: help,
                            markdown: `**Recommendation:** ${help}`,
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
