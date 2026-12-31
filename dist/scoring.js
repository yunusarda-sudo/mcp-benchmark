/** Grade cut-offs, highest first. Single source of truth for CLI, badge and reports. */
export const GRADE_THRESHOLDS = [
    ['A+', 95],
    ['A', 88],
    ['B', 78],
    ['C', 65],
    ['D', 50],
];
export function gradeFromScore(score) {
    for (const [grade, minimum] of GRADE_THRESHOLDS) {
        if (score >= minimum)
            return grade;
    }
    return 'F';
}
/** Highest score that still gets `grade`: one under the next grade up. */
export function maxScoreForGrade(grade) {
    const index = GRADE_THRESHOLDS.findIndex(([name]) => name === grade);
    if (index === 0)
        return 100;
    return GRADE_THRESHOLDS[(index === -1 ? GRADE_THRESHOLDS.length : index) - 1][1] - 1;
}
const BASE_TOKEN_BUDGET = 80;
const TOKENS_PER_PROPERTY = 40;
/** Absolute size that is always worth an info diagnostic regardless of schema richness. */
export const LARGE_DEFINITION_TOKENS = 600;
export const LARGE_DEFINITION_RATIO = 3;
/** Tokens a definition may use before efficiency drops: richer schemas get a larger budget. */
export function tokenBudget(propertyCount, baseBudget = BASE_TOKEN_BUDGET) {
    return baseBudget + TOKENS_PER_PROPERTY * propertyCount;
}
export function tokenRatio(tokenCount, propertyCount, baseBudget) {
    return tokenCount / tokenBudget(propertyCount, baseBudget);
}
export function tokenEfficiencyScore(tokenCount, propertyCount, baseBudget) {
    const ratio = tokenRatio(tokenCount, propertyCount, baseBudget);
    if (ratio <= 1)
        return 100;
    if (ratio <= 1.5)
        return 85;
    if (ratio <= 2)
        return 70;
    if (ratio <= 3)
        return 50;
    return 30;
}
/** TQI before security deductions and caps. */
export function weightedScore(metrics) {
    return Math.round(metrics.schemaStrictness * 0.40 + metrics.semanticDensity * 0.35 + metrics.tokenEfficiency * 0.25);
}
export function isLargeDefinition(tokenCount, propertyCount) {
    return tokenRatio(tokenCount, propertyCount) > LARGE_DEFINITION_RATIO || tokenCount > LARGE_DEFINITION_TOKENS;
}
