import { Grade } from './scoring.js';
import { McpToolDefinition, ServerBenchmarkResult, ToolAnalysisReport } from './types.js';
export declare const V2_BASE_TOKEN_BUDGET = 160;
/** Description length points; unlike v1 a long description loses nothing. */
export declare function descriptionPointsV2(length: number): number;
export interface ScoringCap<Facts> {
    code: string;
    maxGrade: Grade;
    applies: (facts: Facts) => boolean;
    /** Counts and numbers only: definitions are untrusted, so none of their text belongs here. */
    message: (facts: Facts) => string;
    fix: string;
}
export interface ToolCapFacts {
    descriptionLength: number;
    isEnglish: boolean;
    hasUsageGuidance: boolean;
    hasCriticalSecurity: boolean;
    parameters: number;
    documented: number;
    untyped: number;
    hasObjectRoot: boolean;
    hasUndocumentedNested: boolean;
    hasValidName: boolean;
}
export interface ServerCapFacts {
    tools: number;
    belowA: number;
    belowB: number;
    failed: number;
}
export declare const TOOL_CAPS: ReadonlyArray<ScoringCap<ToolCapFacts>>;
export declare const SERVER_CAPS: ReadonlyArray<ScoringCap<ServerCapFacts>>;
export declare function applyToolCaps(tool: McpToolDefinition, report: ToolAnalysisReport, hasCriticalSecurity: boolean): ToolAnalysisReport;
export declare function applyServerCaps(result: ServerBenchmarkResult): ServerBenchmarkResult;
/**
 * Why a v2 result has its grade: what limited it, what the next grade needs and, when that line does
 * not already name tool fixes, the strictest tool limits. Plain text from our own strings and counts.
 */
export declare function explainGrade(result: ServerBenchmarkResult): string[];
