import { ALL_RULES, hasValidPropertyType, createTypeChecker, PROMPT_INJECTION_PATTERNS, matchSecurityPatterns, schemaDescriptions, FLUFF_PATTERNS, IMPERATIVE_ACTION_VERBS, } from './rules/index.js';
import { gradeFromScore, tokenEfficiencyScore, weightedScore } from './scoring.js';
import { applyServerCaps, applyToolCaps, descriptionPointsV2, V2_BASE_TOKEN_BUDGET } from './scoringV2.js';
export { hasValidPropertyType, PROMPT_INJECTION_PATTERNS, FLUFF_PATTERNS, IMPERATIVE_ACTION_VERBS, };
export function estimateTokenCount(text) {
    if (!text)
        return 0;
    // Standard heuristic: ~4 characters per token for English text/JSON
    return Math.ceil(text.length / 4);
}
export function analyzeToolDefinition(tool, options = {}) {
    const isV2 = options.scoring === 'v2';
    const schema = tool.inputSchema || {};
    const properties = schema.properties || {};
    const propKeys = Object.keys(properties);
    const required = Array.isArray(schema.required) ? schema.required : [];
    const validRequired = schema.required === undefined
        || (Array.isArray(schema.required) && schema.required.every(key => typeof key === 'string'));
    const desc = (tool.description || '').trim();
    let rawJson;
    try {
        rawJson = JSON.stringify(tool);
    }
    catch (error) {
        if (/call stack|recursion/i.test(error.message))
            throw new Error('Tool schema nested too deeply');
        throw error;
    }
    const tokenCount = estimateTokenCount(rawJson);
    const context = {
        tool,
        options,
        properties,
        propKeys,
        required,
        validRequired,
        desc,
        tokenCount,
    };
    // Run all pluggable rules to gather diagnostics
    const diagnostics = [];
    for (const rule of ALL_RULES) {
        const findings = rule.check(context);
        diagnostics.push(...findings);
    }
    // 1. Schema Strictness Evaluation (0 - 100)
    let schemaScore = 0;
    if (schema.type === 'object') {
        schemaScore += 20;
    }
    if (propKeys.length > 0) {
        schemaScore += 10;
        let typedCount = 0;
        let describedPropsCount = 0;
        let enumConstrainedCount = 0;
        const isTypedProp = createTypeChecker(schema);
        for (const key of propKeys) {
            const prop = properties[key];
            if (isTypedProp(prop)) {
                typedCount++;
            }
            if (prop && (prop.description || prop.title)) {
                describedPropsCount++;
            }
            if (prop && (Array.isArray(prop.enum) || prop.pattern || prop.minimum !== undefined || prop.maximum !== undefined)) {
                enumConstrainedCount++;
            }
        }
        const typeRatio = typedCount / propKeys.length;
        schemaScore += Math.round(typeRatio * 30);
        const descRatio = describedPropsCount / propKeys.length;
        schemaScore += Math.round(descRatio * 20);
        if (validRequired)
            schemaScore += 10;
        if (enumConstrainedCount > 0) {
            schemaScore += 10;
        }
    }
    else {
        // Parameterless tool: no per-property evidence to reward, so it must not out-score
        // fully specified schemas. Root type (+20) is already counted above.
        schemaScore += 30;
        if (schema.additionalProperties === false)
            schemaScore += 10;
    }
    // 2. Semantic Density Evaluation (0 - 100)
    let semanticScore = 0;
    if (desc.length > 0) {
        semanticScore = 35;
        if (isV2) {
            semanticScore += descriptionPointsV2(desc.length);
        }
        else if (desc.length >= 25 && desc.length <= 400) {
            semanticScore += 35;
        }
        else if (desc.length > 400) {
            semanticScore += 20;
        }
        else {
            semanticScore += 15;
        }
        let hasFluff = false;
        for (const pattern of FLUFF_PATTERNS) {
            if (pattern.test(desc)) {
                hasFluff = true;
                break;
            }
        }
        if (!hasFluff) {
            semanticScore += 30;
        }
    }
    // 3. Context Token Footprint Efficiency (0 - 100)
    const tokenScore = tokenEfficiencyScore(tokenCount, propKeys.length, isV2 ? V2_BASE_TOKEN_BUDGET : undefined);
    // 4. Security & Prompt-Injection Hygiene
    const securityMatches = [desc, ...schemaDescriptions(schema).map((location) => location.text)]
        .flatMap(matchSecurityPatterns);
    const securityPenalty = securityMatches
        .reduce((total, pattern) => total + pattern.penalty, 0);
    // Weighted Tool Quality Index (TQI)
    const rawScore = weightedScore({
        schemaStrictness: schemaScore,
        semanticDensity: semanticScore,
        tokenEfficiency: tokenScore,
    });
    const overallScore = Math.max(0, rawScore - securityPenalty);
    const report = {
        toolName: tool.name,
        tokenCount,
        propertiesCount: propKeys.length,
        requiredCount: required.length,
        hasEnumConstraints: propKeys.some((k) => properties[k]?.enum),
        hasDescriptionsForParams: propKeys.every((k) => properties[k]?.description),
        metrics: {
            schemaStrictness: Math.min(100, Math.max(0, schemaScore)),
            semanticDensity: Math.min(100, Math.max(0, semanticScore)),
            tokenEfficiency: Math.min(100, Math.max(0, tokenScore)),
            overallScore: Math.min(100, Math.max(0, overallScore)),
        },
        findings: diagnostics.map(diagnostic => (diagnostic.severity === 'critical' || diagnostic.severity === 'high'
            ? `${diagnostic.severity.toUpperCase()}: ${diagnostic.message}`
            : diagnostic.message)),
        diagnostics,
    };
    if (!isV2)
        return report;
    return applyToolCaps(tool, report, securityMatches.some((match) => match.severity === 'critical'));
}
export function benchmarkServerTools(serverName, tools, options) {
    const finish = (result) => (options?.scoring === 'v2' ? applyServerCaps(result) : result);
    if (tools.length === 0) {
        return finish({
            serverName,
            toolsAnalyzed: 0,
            totalTokens: 0,
            averageTokensPerTool: 0,
            averageSchemaStrictness: 0,
            averageSemanticDensity: 0,
            averageTokenEfficiency: 0,
            overallTQI: 0,
            grade: 'F',
            tools: [],
        });
    }
    const toolReports = tools.map(tool => analyzeToolDefinition(tool, options));
    const totalTokens = toolReports.reduce((acc, t) => acc + t.tokenCount, 0);
    const avgStrictness = Math.round(toolReports.reduce((acc, t) => acc + t.metrics.schemaStrictness, 0) / tools.length);
    const avgDensity = Math.round(toolReports.reduce((acc, t) => acc + t.metrics.semanticDensity, 0) / tools.length);
    const avgEfficiency = Math.round(toolReports.reduce((acc, t) => acc + t.metrics.tokenEfficiency, 0) / tools.length);
    const overallTQI = Math.round(toolReports.reduce((acc, t) => acc + t.metrics.overallScore, 0) / tools.length);
    const grade = gradeFromScore(overallTQI);
    return finish({
        serverName,
        toolsAnalyzed: tools.length,
        totalTokens,
        averageTokensPerTool: Math.round(totalTokens / tools.length),
        averageSchemaStrictness: avgStrictness,
        averageSemanticDensity: avgDensity,
        averageTokenEfficiency: avgEfficiency,
        overallTQI,
        grade,
        tools: toolReports,
    });
}
