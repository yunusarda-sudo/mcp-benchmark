export interface McpToolDefinition {
    name: string;
    description?: string;
    outputSchema?: Record<string, unknown>;
    inputSchema?: {
        type?: string;
        properties?: Record<string, any>;
        required?: string[];
        [key: string]: any;
    };
}
export type DiagnosticSeverity = 'info' | 'warning' | 'high' | 'critical';
export interface ToolDiagnostic {
    code: string;
    severity: DiagnosticSeverity;
    path: string;
    message: string;
    suggestion: string;
}
export interface AnalysisOptions {
    englishStyle?: boolean;
    /** `v2` caps the grade on serious gaps and reports why. Default: `v1`. */
    scoring?: 'v1' | 'v2';
}
/** Why a v2 grade cannot be higher than `maxGrade`. */
export interface ScoringLimit {
    code: string;
    maxGrade: ServerBenchmarkResult['grade'];
    message: string;
    fix: string;
}
export interface MetricBreakdown {
    schemaStrictness: number;
    semanticDensity: number;
    tokenEfficiency: number;
    overallScore: number;
}
export interface ToolAnalysisReport {
    toolName: string;
    tokenCount: number;
    propertiesCount: number;
    requiredCount: number;
    hasEnumConstraints: boolean;
    hasDescriptionsForParams: boolean;
    metrics: MetricBreakdown;
    findings: string[];
    /** Stable rule IDs and JSON Pointers. Older persisted reports may omit this field. */
    diagnostics?: ToolDiagnostic[];
    /** Grade caps that apply, strictest first. Only with `--scoring v2`. */
    limits?: ScoringLimit[];
}
export interface ServerBenchmarkResult {
    serverName: string;
    toolsAnalyzed: number;
    totalTokens: number;
    averageTokensPerTool: number;
    averageSchemaStrictness: number;
    averageSemanticDensity: number;
    averageTokenEfficiency: number;
    overallTQI: number;
    grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
    tools: ToolAnalysisReport[];
    /** Present only with `--scoring v2`. */
    scoring?: 'v2';
    limits?: ScoringLimit[];
}
export interface McpServerConfigEntry {
    /** Transport hint used by some clients: "stdio", "http", "streamable-http" or "sse". */
    type?: string;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    headers?: Record<string, string>;
}
export interface McpConfigFile {
    mcpServers?: Record<string, McpServerConfigEntry>;
    servers?: Record<string, McpServerConfigEntry>;
}
export interface FixChange {
    toolName: string;
    action: string;
    detail: string;
}
export interface FixResult {
    tools: McpToolDefinition[];
    changes: FixChange[];
}
