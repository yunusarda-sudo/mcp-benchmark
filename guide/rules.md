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
