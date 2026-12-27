import { RuleDefinition } from './types.js';
import { DiagnosticSeverity } from '../types.js';
interface SecurityPattern {
    code: string;
    regex: RegExp;
    severity: DiagnosticSeverity;
    title: string;
    penalty: number;
    lowered?: {
        regex: RegExp;
        title: string;
        elsewhere?: RegExp;
    };
}
export declare const PROMPT_INJECTION_PATTERNS: SecurityPattern[];
export declare function matchSecurityPatterns(text: string): SecurityPattern[];
export declare function schemaDescriptions(schema: unknown): {
    path: string;
    name: string;
    text: string;
}[];
export declare const promptInjectionRule: RuleDefinition;
export declare const securityRules: RuleDefinition[];
export {};
