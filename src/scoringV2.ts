/**
 * Opt-in grading (`--scoring v2`). An average hides serious gaps, so a score is computed and then
 * capped: each cap names the best grade a tool or server can still get, and why.
 */
import { createTypeChecker } from './rules/schemaRules.js';
import { MAX_NAME_LENGTH, NAME_PATTERN } from './rules/namingRules.js';
import { GRADE_THRESHOLDS, Grade, gradeFromScore, maxScoreForGrade, weightedScore } from './scoring.js';
import { McpToolDefinition, ScoringLimit, ServerBenchmarkResult, ToolAnalysisReport } from './types.js';

export const V2_BASE_TOKEN_BUDGET = 160;

/** Description length points; unlike v1 a long description loses nothing. */
export function descriptionPointsV2(length: number): number {
  if (length >= 80) return 35;
  return length >= 25 ? 20 : 15;
}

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

const documentedUnder = (f: ToolCapFacts, percent: number) => f.documented * 100 < f.parameters * percent;
const undocumented = (f: ToolCapFacts) =>
  `${f.parameters - f.documented} of ${f.parameters} parameters have no description beyond their name`;

export const TOOL_CAPS: ReadonlyArray<ScoringCap<ToolCapFacts>> = [
  {
    code: 'no-description', maxGrade: 'F',
    applies: (f) => f.descriptionLength === 0,
    message: () => 'no description',
    fix: 'Add a description',
  },
  {
    code: 'critical-security', maxGrade: 'F',
    applies: (f) => f.hasCriticalSecurity,
    message: () => 'critical security finding',
    fix: 'Remove the text behind the critical security findings',
  },
  {
    code: 'params-mostly-undocumented', maxGrade: 'D',
    applies: (f) => documentedUnder(f, 50),
    message: undocumented,
    fix: 'Describe every parameter',
  },
  {
    code: 'params-partly-undocumented', maxGrade: 'C',
    applies: (f) => !documentedUnder(f, 50) && documentedUnder(f, 80),
    message: undocumented,
    fix: 'Describe every parameter',
  },
  {
    code: 'params-some-undocumented', maxGrade: 'A',
    applies: (f) => !documentedUnder(f, 80) && documentedUnder(f, 100),
    message: undocumented,
    fix: 'Describe every parameter',
  },
  {
    code: 'params-untyped', maxGrade: 'C',
    applies: (f) => f.untyped * 100 > f.parameters * 20,
    message: (f) => `${f.untyped} of ${f.parameters} parameters have no type`,
    fix: 'Give every parameter a type',
  },
  {
    code: 'root-type-not-object', maxGrade: 'C',
    applies: (f) => !f.hasObjectRoot,
    message: () => 'inputSchema.type is not "object"',
    fix: 'Set inputSchema.type to "object"',
  },
  {
    code: 'short-description', maxGrade: 'B',
    applies: (f) => f.descriptionLength > 0 && f.descriptionLength < 80,
    message: (f) => `description is ${f.descriptionLength} characters, under 80`,
    fix: 'Write at least 80 characters of description',
  },
  {
    code: 'long-description', maxGrade: 'B',
    applies: (f) => f.descriptionLength > 2048,
    message: (f) => `description is ${f.descriptionLength} characters, over 2048`,
    fix: 'Shorten the description to 2048 characters or fewer',
  },
  {
    code: 'nested-params-undocumented', maxGrade: 'B',
    applies: (f) => f.hasUndocumentedNested,
    message: () => 'nested parameters have no description',
    fix: 'Describe the nested parameters',
  },
  {
    code: 'invalid-name', maxGrade: 'B',
    applies: (f) => !f.hasValidName,
    message: () => `name is not 1-${MAX_NAME_LENGTH} letters, digits, "_", "." or "-"`,
    fix: `Rename to 1-${MAX_NAME_LENGTH} letters, digits, "_", "." or "-"`,
  },
  {
    code: 'no-usage-guidance', maxGrade: 'A',
    applies: (f) => f.isEnglish && !f.hasUsageGuidance,
    message: () => 'description does not say when to use the tool',
    fix: 'Say when to use the tool',
  },
];

const toolsAre = (count: number, total: number, state: string) =>
  `${count} of ${total} ${total === 1 ? 'tool' : 'tools'} ${count === 1 ? 'is' : 'are'} ${state}`;

export const SERVER_CAPS: ReadonlyArray<ScoringCap<ServerCapFacts>> = [
  {
    code: 'many-tools-below-b', maxGrade: 'C',
    applies: (f) => f.belowB * 100 > f.tools * 25,
    message: (f) => `${toolsAre(f.belowB, f.tools, 'below B')} (more than 25%)`,
    fix: 'Raise weak tools to B until at most 25% are below it',
  },
  {
    code: 'some-tools-below-b', maxGrade: 'B',
    applies: (f) => f.belowB * 100 > f.tools * 10 && f.belowB * 100 <= f.tools * 25,
    message: (f) => `${toolsAre(f.belowB, f.tools, 'below B')} (more than 10%)`,
    fix: 'Raise weak tools to B until at most 10% are below it',
  },
  {
    code: 'tool-graded-f', maxGrade: 'B',
    applies: (f) => f.failed > 0,
    message: (f) => toolsAre(f.failed, f.tools, 'graded F'),
    fix: 'Fix every tool graded F',
  },
  {
    code: 'tool-below-a', maxGrade: 'A',
    applies: (f) => f.belowA > 0,
    message: (f) => toolsAre(f.belowA, f.tools, 'below A'),
    fix: 'Raise every tool to A',
  },
  {
    code: 'too-many-tools', maxGrade: 'A',
    applies: (f) => f.tools > 40,
    message: (f) => `${f.tools} tools, more than 40`,
    fix: 'Expose 40 tools or fewer',
  },
];

/** The limits that apply, strictest first. */
function limitsFor<Facts>(caps: ReadonlyArray<ScoringCap<Facts>>, facts: Facts): ScoringLimit[] {
  return caps
    .filter((cap) => cap.applies(facts))
    .map(({ code, maxGrade, message, fix }) => ({ code, maxGrade, message: message(facts), fix }))
    .sort((a, b) => maxScoreForGrade(a.maxGrade) - maxScoreForGrade(b.maxGrade));
}

function cappedScore(score: number, limits: ScoringLimit[]): number {
  return Math.min(score, ...limits.map((limit) => maxScoreForGrade(limit.maxGrade)));
}

const FILLER_WORDS = new Set('the a an of to for this your in is optional required parameter value'.split(' '));

function meaningfulWords(text: string): string[] {
  return text
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word && !FILLER_WORDS.has(word))
    .map((word) => word.replace(/s$/, ''));
}

/** A description that only repeats the name explains nothing, unless an enum lists the values. */
function isDocumented(name: string, parameter: any): boolean {
  const description = parameter?.description;
  if (typeof description !== 'string' || !description.trim()) return false;
  if (Array.isArray(parameter.enum) && parameter.enum.length > 0) return true;
  const nameWords = new Set(meaningfulWords(name));
  return meaningfulWords(description).some((word) => !nameWords.has(word));
}

const USAGE_GUIDANCE = /\b(?:use (?:this|it|when|for|to|only|instead|after|before)|when (?:you|the|a|an|to)|call (?:this|it|before|after|first)|instead of|before calling|after calling|do not use|don't use|not for|only (?:use|if|when)|if you|start here|first call|usual)\b/i;
const MAX_NON_LATIN_SHARE = 0.1;
const ENGLISH_HINTS = ['of', 'for', 'to', 'with', 'from', 'by', 'or', 'is'];

/** Deliberately strict: when unsure, the text is not treated as English. */
function isEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (letters - latin > letters * MAX_NON_LATIN_SHARE) return false; // e.g. Korean text naming English fields
  const words = new Set(text.toLowerCase().split(/[^\p{L}\p{M}\p{N}_]+/u)); // "from_date" is one word
  return words.has('the') || words.has('and') || ENGLISH_HINTS.filter((word) => words.has(word)).length >= 2;
}

function toolFacts(tool: McpToolDefinition, report: ToolAnalysisReport, hasCriticalSecurity: boolean): ToolCapFacts {
  const schema = tool.inputSchema || {};
  const properties: Record<string, any> = schema.properties || {};
  const names = Object.keys(properties);
  const isTyped = createTypeChecker(schema);
  const description = (tool.description || '').trim();
  return {
    descriptionLength: description.length,
    isEnglish: isEnglish(description),
    hasUsageGuidance: USAGE_GUIDANCE.test(description),
    hasCriticalSecurity,
    parameters: names.length,
    documented: names.filter((name) => isDocumented(name, properties[name])).length,
    untyped: names.filter((name) => !isTyped(properties[name])).length,
    hasObjectRoot: schema.type === 'object',
    hasUndocumentedNested: report.diagnostics?.some((d) => d.code === 'schema.nested-parameter-descriptions') ?? false,
    hasValidName: NAME_PATTERN.test(tool.name) && tool.name.length <= MAX_NAME_LENGTH,
  };
}

export function applyToolCaps(
  tool: McpToolDefinition,
  report: ToolAnalysisReport,
  hasCriticalSecurity: boolean,
): ToolAnalysisReport {
  const limits = limitsFor(TOOL_CAPS, toolFacts(tool, report, hasCriticalSecurity));
  const overallScore = cappedScore(report.metrics.overallScore, limits);
  return { ...report, metrics: { ...report.metrics, overallScore }, limits };
}

export function applyServerCaps(result: ServerBenchmarkResult): ServerBenchmarkResult {
  const countAtMost = (grade: Grade) =>
    result.tools.filter((tool) => tool.metrics.overallScore <= maxScoreForGrade(grade)).length;
  const limits = limitsFor(SERVER_CAPS, {
    tools: result.toolsAnalyzed,
    belowA: countAtMost('B'),
    belowB: countAtMost('C'),
    failed: countAtMost('F'),
  });
  const overallTQI = cappedScore(result.overallTQI, limits);
  return { ...result, overallTQI, grade: gradeFromScore(overallTQI), scoring: 'v2', limits };
}

/**
 * A score held at its strictest cap although the sub-scores weigh more. Derived from the report, so
 * it also works on parsed JSON.
 */
function wasLowered({ metrics, limits = [] }: ToolAnalysisReport): boolean {
  return limits.length > 0
    && metrics.overallScore === maxScoreForGrade(limits[0].maxGrade)
    && weightedScore(metrics) > metrics.overallScore;
}

/** "label (N tools)" entries, strictest cap first and then the most frequent. */
function countByStrictness(limits: ScoringLimit[], label: 'code' | 'fix'): string[] {
  const groups = new Map<string, { max: number; count: number }>();
  for (const limit of limits) {
    const max = maxScoreForGrade(limit.maxGrade);
    const group = groups.get(limit[label]) ?? { max, count: 0 };
    groups.set(limit[label], { max: Math.min(group.max, max), count: group.count + 1 });
  }
  return [...groups]
    .sort(([, a], [, b]) => a.max - b.max || b.count - a.count)
    .map(([name, { count }]) => `${name} (${count} ${count === 1 ? 'tool' : 'tools'})`);
}

function reasonLine({ tools, limits = [] }: ServerBenchmarkResult, mean: number): string {
  const [strictest] = limits;
  if (strictest && mean > maxScoreForGrade(strictest.maxGrade)) {
    const messages = limits.filter((l) => l.maxGrade === strictest.maxGrade).map((l) => l.message);
    return `Scoring v2, limited by: ${messages.join('; ')} (max ${strictest.maxGrade}).`;
  }
  const lowered = tools.filter(wasLowered);
  if (lowered.length === 0) return 'Scoring v2: the grade is the average tool score; no cap lowered it.';
  const binding = lowered.flatMap(({ limits: own = [] }) => own.filter((l) => l.maxGrade === own[0].maxGrade));
  const scores = tools.length === 1 ? 'tool score' : 'tool scores';
  return `Scoring v2: ${lowered.length} of ${tools.length} ${scores} ${lowered.length === 1 ? 'was' : 'were'} `
    + `lowered by tool caps: ${countByStrictness(binding, 'code').slice(0, 3).join('; ')}.`;
}

/** Where to look when no tool cap explains a low average. */
function weakestArea(result: ServerBenchmarkResult): string {
  const [[name, average]] = ([
    ['schema strictness', result.averageSchemaStrictness],
    ['semantic density', result.averageSemanticDensity],
    ['token efficiency', result.averageTokenEfficiency],
  ] as const).slice().sort(([, a], [, b]) => a - b);
  return average < 100 ? `starting with ${name} (average ${average})` : 'by fixing the findings';
}

/**
 * Why a v2 result has its grade: what limited it, what the next grade needs and, when that line does
 * not already name tool fixes, the strictest tool limits. Plain text from our own strings and counts.
 */
export function explainGrade(result: ServerBenchmarkResult): string[] {
  const { tools, limits = [], overallTQI } = result;
  if (tools.length === 0) return ['Scoring v2: no tools were analyzed.'];

  const mean = Math.round(tools.reduce((sum, tool) => sum + tool.metrics.overallScore, 0) / tools.length);
  const toolLimits = tools.flatMap((tool) => tool.limits ?? []);
  const lines = [reasonLine(result, mean)];
  let namesToolFixes = false;

  const next = [...GRADE_THRESHOLDS].reverse().find(([, minimum]) => minimum > overallTQI);
  if (next) {
    const [grade, minimum] = next;
    const blocks = (limit: ScoringLimit) => maxScoreForGrade(limit.maxGrade) < minimum;
    const steps = limits.filter(blocks).map((limit) => limit.fix);
    if (mean < minimum) {
      const toolFixes = countByStrictness(toolLimits.filter(blocks), 'fix');
      namesToolFixes = toolFixes.length > 0;
      const rise = `Raise the average tool score from ${mean} to ${minimum}`;
      steps.push(...toolFixes, namesToolFixes ? rise : `${rise}, ${weakestArea(result)}`);
    }
    lines.push(`For ${grade}: ${steps.join('; ')}.`);
  }

  if (!namesToolFixes && toolLimits.length) {
    lines.push(`Strictest tool limits: ${countByStrictness(toolLimits, 'fix').slice(0, 3).join('; ')}.`);
  }
  return lines;
}
