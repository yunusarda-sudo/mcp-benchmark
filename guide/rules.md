# Scoring and rules

## Scoring

Each tool gets three sub-scores (0–100), combined into the TQI:

| Dimension | Weight | What it measures |
| :--- | :---: | :--- |
| **Schema Strictness** | 40% | Root `type: "object"`, explicit parameter types, parameter descriptions, a valid `required` array, and constraints (`enum`, `pattern`, `minimum`/`maximum`). A tool with no parameters scores at most 60: `20` for the root type, `+30`, and `+10` with `additionalProperties: false`. |
| **Semantic Density** | 35% | A non-empty description, length between 25 and 400 characters, and no conversational filler. |
| **Token Efficiency** | 25% | Estimated tokens against a budget of `80 + 40 × property count`. Ratio ≤ 1 scores 100, ≤ 1.5 scores 85, ≤ 2 scores 70, ≤ 3 scores 50, above that 30. |

**Security deductions** are subtracted after weighting, once for each pattern that matches the tool description and once for each parameter description it matches: prompt or system override directives and secret exfiltration directives (−45 each), hidden-action and silent-execution directives (−25 each). The score floors at 0.

A server's TQI is the rounded average of its tools' scores.

**Grades:** **A+** ≥ 95 · **A** ≥ 88 · **B** ≥ 78 · **C** ≥ 65 · **D** ≥ 50 · **F** < 50.

Version 1.4.0 changed the scoring (relative token budget, lower cap for zero-argument tools, higher grade thresholds, narrower security patterns). Scores from earlier versions are not comparable. Version 1.5.0 kept the formula, but some tools score higher because it recognises more parameter types and lowers known harmless security matches.

## Scoring v2 (opt-in)

`--scoring v2` is a second grading system. The default is still `v1`, which is described above. v2 is opt-in and may change before it becomes the default in 2.0.0.

An average can hide a serious gap. v2 computes a score and then caps it. Each cap names the best grade that is still possible. The highest score for each cap is A 94, B 87, C 77, D 64 and F 49.

**Tool score.** The v1 formula with two changes:

- Description length: 80 characters or more gets the full 35 points, with no penalty above 400. 25 to 79 gets 20. Under 25 gets 15.
- Token efficiency: the budget is `160 + 40 × property count`.

Security deductions are the same as in v1.

**Server score.** The rounded average of the capped tool scores, then the server caps. `--fail-under` checks this capped score. A server with no tools stays F with 0.

**Tool caps.** The lowest cap wins. A tool with no parameters gets no parameter caps.

| Code | Max grade | Applies when |
| :--- | :---: | :--- |
| `no-description` | F | The tool has no description. |
| `critical-security` | F | Any critical security finding. |
| `params-mostly-undocumented` | D | Fewer than 50% of top-level parameters are documented. |
| `params-partly-undocumented` | C | 50% to under 80% are documented. |
| `params-some-undocumented` | A | 80% to under 100% are documented. |
| `params-untyped` | C | More than 20% of top-level parameters have no type. `$ref`, `enum` and `const` count as typed. |
| `root-type-not-object` | C | `inputSchema.type` is not `"object"`. |
| `short-description` | B | The description is shorter than 80 characters. |
| `long-description` | B | The description is longer than 2048 characters. |
| `nested-params-undocumented` | B | The finding `schema.nested-parameter-descriptions` is present. |
| `invalid-name` | B | The name does not match `^[A-Za-z0-9_.-]{1,64}$`. |
| `no-usage-guidance` | A | An English description does not say when to use the tool. |

**Server caps.**

| Code | Max grade | Applies when |
| :--- | :---: | :--- |
| `many-tools-below-b` | C | More than 25% of tools are below B. |
| `some-tools-below-b` | B | More than 10%, and at most 25%, of tools are below B. |
| `tool-graded-f` | B | At least one tool is F. |
| `tool-below-a` | A | At least one tool is below A. |
| `too-many-tools` | A | More than 40 tools. |

**Documented** means the parameter has a `description` that says more than its name and filler words such as "the value" or "optional". `title` does not count. A parameter with an `enum` only needs a non-blank description.

**Usage guidance** means a phrase such as "use this when", "call this before", "instead of" or "do not use". A description counts as English only if it contains "the" or "and", or two of "of", "for", "to", "with", "from", "by", "or" and "is", and at most 10% of its letters are from a non-Latin script. Otherwise the cap is not applied.

**Findings** are the same in v1 and v2. `description.long` (over 400 characters) still appears under v2, but v2 takes no description points for it. A longer definition can still lower token efficiency, and more than 2048 characters is capped at B.

**Output.** JSON results get `scoring: "v2"` on each server and `limits` on each server and tool. Markdown, HTML and the PR comment say what limited the grade and what the next grade needs. `--scoring v2` cannot be used with `--rules`, `--list-rules`, `--discover`, `--submit` or `--update-leaderboard`.

**Limits.** The thresholds are our own choice. Meaning is not measured, so a long description that says little can still score well.

## Rules

`npx mcp-benchmark --rules` prints this catalog. A rule can emit more specific diagnostic codes, listed in the last column. Those codes appear in reports and SARIF.

| Rule ID | Category | Default severity | Checks | Diagnostic codes |
| :--- | :--- | :---: | :--- | :--- |
| `tool.empty-name` | naming | critical | Tool name is non-empty. | `tool.empty-name` |
| `tool.name-length` | naming | warning | Tool name is at most 64 characters. | `tool.name-length` |
| `tool.invalid-name-format` | naming | warning | Tool name uses only `[a-zA-Z0-9_.-]`. | `tool.invalid-name-format` |
| `schema.root-type` | schema | warning | `inputSchema.type` is `"object"`. | `schema.root-type` |
| `schema.required-fields` | schema | critical | `required` is an array of strings, and each name has a property. A missing property is critical in a closed schema and a warning otherwise. | `schema.invalid-required`, `schema.required-without-property` |
| `schema.property-details` | schema | warning | Parameter types and descriptions, array `items`, empty enums, valid regex `pattern`, `default` matching the declared type, nested object properties, boolean `required` on a property. | `schema.parameter-types`, `schema.parameter-descriptions`, `schema.array-without-items`, `schema.empty-enum`, `schema.invalid-pattern`, `schema.invalid-default`, `schema.nested-parameter-types`, `schema.nested-parameter-descriptions`, `schema.property-boolean-required` |
| `schema.output` | schema | warning | `outputSchema`, when present, is an object with `type: "object"`. | `schema.output-invalid`, `schema.output-root-type` |
| `description.empty` | semantic | critical | The tool has a description. | `description.empty` |
| `description.length` | semantic | info | Description is 25–400 characters. | `description.short`, `description.long` |
| `description.filler` | semantic | info | No conversational filler ("this tool allows you to", "basically", …). | `description.filler` |
| `description.english-action-verb` | semantic | info | Description starts with an action verb. Advisory, only with `--english-style`. | `description.english-action-verb` |
| `security.prompt-hygiene` | security | critical | Prompt override, secret exfiltration, hidden-action and silent-execution directives. Known quoted examples, detector wording and everyday setup are reported as `info`; invisible characters between letters as `warning`, hidden Unicode tag text as `high`. |
| `efficiency.context-footprint` | efficiency | info | Definition is above 3× its token budget or above 600 tokens. | `catalog.large-definition` |
