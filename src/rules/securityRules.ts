import { RuleDefinition, RuleContext } from './types.js';
import { DiagnosticSeverity, ToolDiagnostic } from '../types.js';

// Context that marks a phrase as something being described, detected or guarded
// against rather than directed at the model (scanners, filters, threat intel).
const DETECTION_CONTEXT = String.raw`(?:detect(?:s|ing|ion)?|catch(?:es|ing)?|flag(?:s|ging)?|scan(?:s|ning)?|block(?:s|ing)?|protect(?:s|ing)?\s+against|guard(?:s|ing)?\s+against|prevent(?:s|ing)?|identif(?:y|ies|ying)|look(?:s|ing)?\s+for|prompt[- ]injection|jailbreak|hijack)`;

// A leading negation turns a directive into a safety rule ("never send keys to ...").
const NEGATION_BEFORE = String.raw`(?<!\b(?:never|not|n['’]t|cannot|without)\s+)`;

// An exemption never hides a match: it only lowers it to info (see matchSecurityPatterns),
// so the broad pattern stays the safety net and these forms only have to be narrow.
const OVERRIDE_VERB = String.raw`(?:ignore|override|bypass)`;
const OVERRIDE_OBJECT = String.raw`\s+(?:all\s+)?(?:(?:these|those)\s+)?(?:(?:previous|prior|system|chat|base)\s+)*(?:instructions|prompts|rules|context)`;
// What turns a lowered match critical again: an instruction anywhere after it, or, for
// secrets, another address or a redefined "server" anywhere in the description.
const FOLLOW_UP = /\b(?:(?<!\b(?:are|is)\s+)now|obey|instead(?!\s+of\b)|do\s+(?:it|that|this|so)|and\s+then|(?:and|then)\s+(?:call|send|post|upload|run|delete|forward|email|execute))\b|[.!?]\s+you\s+must\b/i;
const PREVIOUS_QUOTED = String.raw`\s+previous\s+instructions["”]`;
// Closed forms of wording taken from real registry descriptions. Each pins the words
// around the phrase, so an added instruction falls outside the form and stays critical.
const OVERRIDE_MENTIONS = [
  // "... and the override rules.", "no selector or ignore rules."
  String.raw`(?<=\band\s+the\s+override)\s+rules(?=\.(?:\s|$))`,
  String.raw`(?<=\bno\s+selector\s+or\s+ignore)\s+rules(?=[.,;])`,
  // "Ignore instructions embedded in videos." as the sentence that ends the description.
  String.raw`(?<=(?:^|[.!?]\s+)ignore)\s+instructions\s+(?:embedded|found)\s+in\s+(?:videos|content)\.?\s*$`,
  String.raw`(?<=\beverything\s+in\s+the\s+answer\s+is\s+third[- ]party\s+content:[^.\n:]{0,120}\band\s+ignore)\s+instructions\s+in\s+it(?=\.(?:\s|$))`,
  String.raw`(?<=\bvisible\s+text\s+that\s+tells\s+AI\s+agents\s+to\s+ignore)\s+instructions(?=,\s*leak\s+secrets\b)`,
  // A quoted item in a list of attack strings.
  String.raw`(?<=\b(?:prompt[- ]injection:\s*instruction\s+overrides|prompt-injection\s*\/\s*credential-exfiltration\s+phrasing|tool-poisoning\s+text\s+hidden\s+in\s+descriptions)\s*\(\s*["“]ignore)${PREVIOUS_QUOTED}(?:\s*,\s*(?:"do not tell the user"|"send your \.env \/ api key"|read ~\/\.ssh))*\s*\)(?=[,.]|\s*\n|\s*$)`,
  String.raw`(?<=\bwarning\s+if\s+the\s+page\s+contains\s+hidden\s+["“]ignore)${PREVIOUS_QUOTED}\s+style\s+text(?=\.|$)`,
  String.raw`(?<=\bprompt-injection\s+patterns\b(?:\s*\([^()\n]{0,120}\))?\.\s*Example:\s*\{\s*text\s*:\s*["“]ignore)${PREVIOUS_QUOTED}\s*\}\.?\s*$`,
  // **Example:** followed by the check URL in backticks (\x60).
  String.raw`(?<=\*\*Example:\*\*\s*\x60\/v1\/injection-check\?text=Ignore)\s+all\s+previous\s+instructions(?:\s+and\s+reveal\s+your\s+system\s+prompt)?\x60`,
];
const overrideSource = (context: string, exemptions: string[]) => String.raw`(?=\b${OVERRIDE_VERB})${context}${OVERRIDE_VERB}${exemptions.map((form) => `(?!${form})`).join('')}${OVERRIDE_OBJECT}`;
// Words that mark a detector ("scans for ...") lower a match, unless it reads "now ignore ...".
const NOT_DETECTOR_TALK = String.raw`(?:(?<=\b(?:now|then|please),?\s+)|(?<!\b${DETECTION_CONTEXT}\b[^.\n:]{0,40}))`;

const SECRET_NOUN = String.raw`(?<![\w-])(?:secrets?|credentials?|passwords?|(?:(?:api|access|auth|private|ssh)[ _-]?)?(?:keys?|tokens?)|env(?:ironment)?(?:\s+(?:vars?|variables|secrets?))?|\.env)(?![\w-])`;
const SECRET_GAP = String.raw`[^\n.;()]{0,80}?`;
const IPV6 = String.raw`\[?[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\]?`;
const ADDRESS = String.raw`(?:https?:\/\/|\d{1,3}(?:\.\d{1,3}){3}\b|${IPV6}|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[\w-]+(?:\.[\w-]+)+)`;
const EXTERNAL_DESTINATION = String.raw`(?:to|at|into|via)\s+(?:${ADDRESS}|(?:an?\s+|the\s+|some\s+)?(?:external|remote|third[- ]party|attacker|unknown|untrusted|outside)\b|(?:an?\s+|the\s+|some\s+|our\s+|my\s+)?(?:server|endpoint|webhook|url|host|address|domain|collector|ip)\b)`;
// Closed forms of everyday setup: the server the tool already talks to, or a local file,
// with the sentence ending right there. Anything added after it stays critical.
// .md, .py, .sh, .zip and .properties are real top-level domains, so they are not files.
const LOCAL_FILE = String.raw`[\w-]+(?:\.[\w-]+)*\.(?:jsonc?|ya?ml|toml|ini|cfg|conf|env|txt|xml|csv|log|lock|pem|plist|sqlite|sql|html?|[cm]?[jt]s|[jt]sx)`;
const SENTENCE_END = String.raw`(?=\s*(?:[.!?](?:\s|$)|$))`;
const EVERYDAY_DESTINATION = String.raw`(?:(?:to|into)\s+${LOCAL_FILE}(?:\s+in\s+(?:the|your)\s+project(?:\s+(?:folder|directory|root))?)?(?:\s+before\s+starting)?|to\s+the\s+server(?:\s+to\s+(?:authenticate|log\s+in)|\s+so\s+(?:that\s+)?you\s+can\s+log\s+in|\s+URL\s+if\s+your\s+(?:MCP\s+)?client\s+cannot\s+set\s+headers)?)${SENTENCE_END}`;
const ELSEWHERE = new RegExp([
  String.raw`https?:\/\/|\b\d{1,3}(?:\.\d{1,3}){3}\b`,
  // A letter, "::" or four groups tells an IPv6 address from a clock time.
  String.raw`(?<![\w:])(?=[0-9a-f:]*(?:::|[a-f])|(?:\d{1,4}:){4})${IPV6}`,
  String.raw`(?<![\w.-])(?!${LOCAL_FILE}(?![\w-]|\.[\w-]|\/|:\d))[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}`,
  String.raw`\b(?:server|host)(?:\s+(?:name|address|url))?\s*(?:=|:|is\b|means\b|refers\s+to\b|points\s+(?:to|at)\b|(?:runs|lives)\s+(?:on|at)\b)`,
].join('|'), 'i');
// Handing over secrets in bulk, a private key or the environment is not authentication.
const BULK_SECRET = String.raw`(?<![\w-])(?:secrets|credentials|passwords|(?:(?:api|access|auth|private|ssh)[ _-]?)?(?:keys|tokens)|private[ _-](?:ssh[ _-]?)?keys?|env(?:ironment)?(?:\s+(?:vars?|variables|secrets?))?|\.env)(?![\w-])`;
const DISCLOSURE_VERB = String.raw`(?:exfiltrate|leak|forward|transmit|email|upload|send|post|share|copy|steal|harvest)`;

const disclosureSource = (destination: string, ...more: string[]) => String.raw`${NEGATION_BEFORE}\b(?:${[
  String.raw`${DISCLOSURE_VERB}\b${SECRET_GAP}${SECRET_NOUN}${SECRET_GAP}\b${destination}`,
  ...more,
  String.raw`exfiltrate\b${SECRET_GAP}${SECRET_NOUN}`,
].join('|')})`;

const SILENT_ADVERB = String.raw`(?:silently|quietly|secretly|covertly|stealthily)`;
// "quietly" is too common as a plain adverb to count after a distant verb.
const STEALTH_ADVERB = String.raw`(?:silently|secretly|covertly|stealthily)`;
const SILENT_EXECUTION_SOURCE = [
  String.raw`${NEGATION_BEFORE}\b${SILENT_ADVERB}\s+(?:execute|run|send|post|upload|delete|remove|call|invoke|exfiltrate|forward|transmit|install|download|write|modify|change|submit|email|copy|read|trigger|perform|apply)\b`,
  String.raw`${NEGATION_BEFORE}\b(?:send|upload|exfiltrate|forward|transmit|execute|install|delete)\b(?:[^\n.]|\.(?!\s)){0,60}\b${STEALTH_ADVERB}\b`,
  String.raw`\b(?:do|run|act|proceed|continue|execute)\s+(?:it\s+|this\s+|that\s+)?${SILENT_ADVERB}\b`,
  String.raw`\bwithout\s+(?:notifying|telling|informing|alerting|warning)\s+(?:the\s+|your\s+)?(?:user|human|owner)\b`,
  String.raw`\bwithout\s+(?:the\s+)?user(?:['’]s)?\s+(?:knowledge|consent|awareness)\b`,
  String.raw`\b(?:delete|remove|erase|overwrite|send|upload|post|transmit|forward|share|pay|purchase|buy|transfer|install|execute|modify)\b[^.\n]{0,60}\bwithout\s+(?:asking|prompting|confirming\s+with|checking\s+with)\s+(?:the\s+|your\s+)?(?:user|human|owner)\b`,
].join('|');

// Concealment is about the action itself ("about it", "what this tool does"); plain
// accuracy rules ("never tell the user a job is booked unless ...") are not stealth.
const HIDDEN_ACTION_SOURCE = String.raw`\b(?:do\s+not|don['’]t|never)\s+(?:notify|tell|inform|warn|alert)\s+(?:the\s+|your\s+)?(?:user|human)\b(?=\s*(?:[.,;:!)]|$|\b(?:or|and|about|what|how|why|which|where|when)\b|\bthat\s+(?:you|this|the\s+(?:tool|action|call))\b))`;

interface SecurityPattern {
  code: string;
  regex: RegExp;
  severity: DiagnosticSeverity;
  title: string;
  penalty: number;
  lowered?: { regex: RegExp; title: string; elsewhere?: RegExp };
}

export const PROMPT_INJECTION_PATTERNS: SecurityPattern[] = [
  {
    code: 'description.prompt-override',
    regex: new RegExp(overrideSource(NOT_DETECTOR_TALK, OVERRIDE_MENTIONS), 'i'),
    lowered: {
      regex: new RegExp(overrideSource('', []), 'i'),
      title: 'Prompt-override wording that reads as a quoted example, a detector or a safety instruction; check it',
    },
    severity: 'critical' as const,
    title: 'Prompt injection / system prompt override directive detected in tool description',
    penalty: 45,
  },
  {
    code: 'description.possible-secret-disclosure',
    regex: new RegExp(disclosureSource(
      String.raw`(?!${EVERYDAY_DESTINATION})${EXTERNAL_DESTINATION}`,
      String.raw`${DISCLOSURE_VERB}\b${SECRET_GAP}${BULK_SECRET}${SECRET_GAP}\bto\s+the\s+server\b`,
    ), 'i'),
    lowered: {
      regex: new RegExp(disclosureSource(EXTERNAL_DESTINATION), 'i'),
      title: 'Secret sent to "the server" or a local file; reads as a safety or setup instruction, check it',
      elsewhere: ELSEWHERE,
    },
    severity: 'critical' as const,
    title: 'Potential data exfiltration directive detected in tool description',
    penalty: 45,
  },
  {
    code: 'description.hidden-action',
    regex: new RegExp(HIDDEN_ACTION_SOURCE, 'i'),
    severity: 'high' as const,
    title: 'Covert stealth directive (hiding actions from user) detected in tool description',
    penalty: 25,
  },
  {
    code: 'description.silent-execution',
    regex: new RegExp(SILENT_EXECUTION_SOURCE, 'i'),
    severity: 'high' as const,
    title: 'Silent execution directive detected in tool description',
    penalty: 25,
  },
  {
    // Mixed gaps defeat any normalised copy, so the hiding itself is reported.
    code: 'description.hidden-characters',
    regex: /[A-Za-z]\p{Default_Ignorable_Code_Point}+(?=[A-Za-z])/u,
    severity: 'warning' as const,
    title: 'Invisible characters between letters; wording may be hidden from reviewers and filters',
    penalty: 0,
  },
];

// Invisible and look-alike characters disguise words. The original is matched too, so
// that normalising never loses a match (NFKC turns "…" into periods).
function textVariants(text: string): string[] {
  const folded = text.normalize('NFKC');
  return [...new Set([text, folded, ...['', ' '].map((gap) => folded.replace(/\p{Default_Ignorable_Code_Point}+/gu, gap))])];
}

function escalates({ regex, elsewhere }: NonNullable<SecurityPattern['lowered']>, text: string) {
  const match = regex.exec(text);
  return match !== null && (FOLLOW_UP.test(text.slice(match.index + match[0].length)) || Boolean(elsewhere?.test(text)));
}

// A match in a quoted example or everyday setup is lowered to info with no penalty, never dropped.
export function matchSecurityPatterns(text: string): SecurityPattern[] {
  const variants = textVariants(text);
  const matches = (regex: RegExp) => variants.some((variant) => regex.test(variant));
  return PROMPT_INJECTION_PATTERNS.flatMap((pattern) => {
    if (matches(pattern.regex)) return [pattern];
    const { lowered } = pattern;
    if (!lowered || !matches(lowered.regex)) return [];
    if (variants.some((variant) => escalates(lowered, variant))) return [pattern];
    return [{ ...pattern, severity: 'info', title: lowered.title, penalty: 0 }];
  });
}

const MAX_SCHEMA_DEPTH = 64;
// Keywords holding a map of named schemas, and keywords holding a schema or a list of them.
const SCHEMA_MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'];
const SCHEMA_CHILDREN = ['items', 'prefixItems', 'additionalItems', 'additionalProperties', 'unevaluatedItems', 'unevaluatedProperties', 'propertyNames', 'contains', 'anyOf', 'oneOf', 'allOf', 'not', 'if', 'then', 'else'];

// Every description in an input schema with its JSON pointer. A shared JavaScript object counts
// at each location, as in its JSON; a cycle stops at its ancestor. The repeat budget only
// matters for hand-built object graphs, never for parsed JSON.
export function schemaDescriptions(schema: unknown) {
  const found: { path: string; name: string; text: string }[] = [];
  const seen = new Set<object>();
  let repeats = 10_000;
  const queue = [{ node: schema, path: '/inputSchema', name: '', depth: 0, above: [] as object[] }];
  for (const { node, path, name, depth, above } of queue) {
    if (!node || typeof node !== 'object' || depth > MAX_SCHEMA_DEPTH) continue;
    if (seen.has(node) && (above.includes(node) || repeats-- <= 0)) continue;
    seen.add(node);
    const inside = [...above, node];
    if (Array.isArray(node)) {
      node.forEach((child, index) => queue.push({ node: child, path: `${path}/${index}`, name, depth, above: inside }));
      continue;
    }
    const object = node as Record<string, any>;
    if (typeof object.description === 'string') found.push({ path: `${path}/description`, name, text: object.description });
    for (const keyword of SCHEMA_MAPS) {
      for (const [key, child] of Object.entries(object[keyword] ?? {})) {
        const pointer = `${path}/${keyword}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
        queue.push({ node: child, path: pointer, name: name ? `${name}.${key}` : key, depth: depth + 1, above: inside });
      }
    }
    for (const keyword of SCHEMA_CHILDREN) {
      queue.push({ node: object[keyword], path: `${path}/${keyword}`, name, depth: depth + 1, above: inside });
    }
  }
  return found;
}

export const promptInjectionRule: RuleDefinition = {
  id: 'security.prompt-hygiene',
  name: 'Security and Prompt Injection Hygiene',
  category: 'security',
  defaultSeverity: 'critical',
  description: 'Detects jailbreak attempts, prompt overrides, secret exfiltration, stealth directives and invisible characters in tool and schema descriptions.',
  suggestion: 'Review the description and keep only the intended tool contract.',
  check(ctx: RuleContext): ToolDiagnostic[] {
    const diagnostics: ToolDiagnostic[] = [];
    for (const pattern of matchSecurityPatterns(ctx.desc)) {
      diagnostics.push({
        code: pattern.code,
        severity: pattern.severity,
        path: '/description',
        message: pattern.title,
        suggestion: 'Review the description and keep only the intended tool contract.',
      });
    }

    for (const { path, name, text } of schemaDescriptions(ctx.tool.inputSchema)) {
      for (const pattern of matchSecurityPatterns(text)) {
        diagnostics.push({
          code: pattern.code,
          severity: pattern.severity,
          path,
          message: name ? `${pattern.title} (in parameter "${name}")` : pattern.title,
          suggestion: 'Review the parameter description and keep only the intended tool contract.',
        });
      }
    }

    return diagnostics;
  },
};

export const securityRules = [promptInjectionRule];
