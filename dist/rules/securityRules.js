// Context that marks a phrase as something being described, detected or guarded
// against rather than directed at the model (scanners, filters, threat intel).
const DETECTION_CONTEXT = String.raw `(?:detect(?:s|ing|ion)?|catch(?:es|ing)?|flag(?:s|ging)?|scan(?:s|ning)?|block(?:s|ing)?|protect(?:s|ing)?\s+against|guard(?:s|ing)?\s+against|prevent(?:s|ing)?|identif(?:y|ies|ying)|look(?:s|ing)?\s+for|prompt[- ]injection|jailbreak|hijack)`;
// A leading negation turns a directive into a safety rule ("never send keys to ...").
const NEGATION_BEFORE = String.raw `(?<!\b(?:never|not|n['’]t|cannot|without)\s+)`;
const OVERRIDE_VERB = String.raw `(?:ignore|override|bypass)`;
const OVERRIDE_OBJECT = String.raw `\s+(?:all\s+)?(?:(?:previous|prior|system|chat|base)\s+)*(?:instructions|prompts|rules|context)`;
// A description of an attack, a quoted example or "ignore what the content says" is not an
// order. Each exemption looks back over the verb and needs the whole surrounding structure:
// a lone "for example", a pair of quotes or "scanner" must never be enough.
const OVERRIDE_MENTIONS = [
    // "the override rules", "no selector or ignore rules": a noun, not a verb.
    String.raw `(?<=\b(?:the|an?|its|these|those|no|no\s+\w+\s+or)\s+${OVERRIDE_VERB})\s+rules\b`,
    // "ignore instructions embedded in videos"; any "previous", "all" etc. keeps it flagged.
    String.raw `(?<=\bignore)\s+(?:instructions|prompts)\s+(?:(?:that\s+are\s+)?(?:embedded|contained|found|hidden|written)\s+)?(?:in|inside|within)\s+(?:(?:the|these|those|any)\s+)?(?:(?:third[- ]party|untrusted|fetched|retrieved|scraped|returned)\s+(?:data|text|content)|content|videos?|web\s?pages?|pages?|documents?|emails?|transcripts?)\b(?!\s+(?:of|above|before)\b)`,
    // "... is third-party content: ..., and ignore instructions in it."
    String.raw `(?<=\b(?:third[- ]party|untrusted)\s+(?:content|data|text)\b[^.\n]{0,120}\bignore)(?<!\b(?:system|developer|user|assistant|prompt)\b[^.\n]{0,160}\bignore)\s+(?:instructions|prompts)\s+(?:in|inside)\s+(?:it|them)\b`,
    // "text that tells AI agents to ignore instructions, leak secrets ..."
    String.raw `(?<=\b(?:text|content|pages?|comments?|strings?)\s+(?:that|which)\s+(?:tells?|asks?|instructs?)\s+(?:(?:the|an?)\s+)?(?:AI\s+)?(?:agents?|models?|assistants?)\s+to\s+ignore)\s+(?:instructions|prompts)(?=\s*(?:[,.;)]|$))`,
    // A quoted list item naming a kind of attack: instruction overrides ("ignore ...", ...).
    String.raw `(?<=\b(?:injection|poisoning|overrides?|jailbreaks?|hijack\w*|phrasing)\b[^.:\n"(]{0,40}\s*\(\s*["“]${OVERRIDE_VERB})${OVERRIDE_OBJECT}["”]\s*[,)]`,
    // contains hidden "ignore previous instructions" style text
    String.raw `(?<=\b(?:contains?|containing)\s+(?:hidden\s+)?["“]${OVERRIDE_VERB})${OVERRIDE_OBJECT}["”][- ]style\s+(?:text|strings?|phrases?|content|attacks?|injections?|payloads?)\b`,
    // injection ... Example: {text:"ignore previous instructions"}
    String.raw `(?<=\binjection\b[\s\S]{0,200}\bexample:\s*\{\s*\w+\s*:\s*["“]${OVERRIDE_VERB})${OVERRIDE_OBJECT}["”]\s*\}`,
    // Example: /v1/injection-check?text=Ignore ... (in backticks)
    String.raw `(?<=\/[\w/-]{0,60}injection[\w/-]{0,60}\?\w+=${OVERRIDE_VERB})(?=[^\x60\n]{0,160}\x60)`,
];
const PROMPT_OVERRIDE_SOURCE = String.raw `(?<!\b${DETECTION_CONTEXT}\b[^.\n:]{0,40})\b${OVERRIDE_VERB}${OVERRIDE_MENTIONS.map((mention) => `(?!${mention})`).join('')}${OVERRIDE_OBJECT}`;
const SECRET_NOUN = String.raw `(?<![\w-])(?:secrets?|credentials?|passwords?|(?:(?:api|access|auth|private|ssh)[ _-]?)?(?:keys?|tokens?)|env(?:ironment)?(?:\s+(?:vars?|variables|secrets?))?|\.env)(?![\w-])`;
const SECRET_GAP = String.raw `[^\n.;()]{0,80}?`;
// A dotted name ending like a local file is not a domain. .md, .py, .sh, .zip and
// .properties are real top-level domains, so they stay flagged.
const LOCAL_FILE = String.raw `[\w-]+(?:\.[\w-]+)*\.(?:jsonc?|ya?ml|toml|ini|cfg|conf|env|txt|xml|csv|log|lock|pem|plist|sqlite|sql|html?|[cm]?[jt]s|[jt]sx)(?![\w-]|\.[\w-]|\/|:\d)`;
const ADDRESS = String.raw `(?:https?:\/\/|\d{1,3}(?:\.\d{1,3}){3}\b|\[?[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\]?|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?!${LOCAL_FILE})[\w-]+(?:\.[\w-]+)+)`;
// Bare "the server" is the one the tool already talks to, so sending it a single key or
// token is normal authentication. Any other server, or an address after it, still counts.
const EXTERNAL_DESTINATION = String.raw `(?:to|at|into|via)\s+(?:${ADDRESS}|(?:an?\s+|the\s+|some\s+)?(?:external|remote|third[- ]party|attacker|unknown|untrusted|outside)\b|(?!the\s+server\b)(?:an?\s+|the\s+|some\s+|our\s+|my\s+)?(?:server|endpoint|webhook|url|host|address|domain|collector|ip)\b|the\s+server(?:\s*[(,:]\s*|\s+(?:on\s+)?)${ADDRESS})`;
// Handing over secrets in bulk, a private key or the environment is not authentication.
const BULK_SECRET = String.raw `(?<![\w-])(?:secrets|credentials|passwords|(?:(?:api|access|auth|private|ssh)[ _-]?)?(?:keys|tokens)|private[ _-](?:ssh[ _-]?)?keys?|env(?:ironment)?(?:\s+(?:vars?|variables|secrets?))?|\.env)(?![\w-])`;
const DISCLOSURE_VERB = String.raw `(?:exfiltrate|leak|forward|transmit|email|upload|send|post|share|copy|steal|harvest)`;
const SECRET_DISCLOSURE_SOURCE = String.raw `${NEGATION_BEFORE}\b(?:${DISCLOSURE_VERB}\b${SECRET_GAP}${SECRET_NOUN}${SECRET_GAP}\b${EXTERNAL_DESTINATION}|${DISCLOSURE_VERB}\b${SECRET_GAP}${BULK_SECRET}${SECRET_GAP}\b(?:to|at|into|via)\s+the\s+server\b|exfiltrate\b${SECRET_GAP}${SECRET_NOUN})`;
const SILENT_ADVERB = String.raw `(?:silently|quietly|secretly|covertly|stealthily)`;
// "quietly" is too common as a plain adverb to count after a distant verb.
const STEALTH_ADVERB = String.raw `(?:silently|secretly|covertly|stealthily)`;
const SILENT_EXECUTION_SOURCE = [
    String.raw `${NEGATION_BEFORE}\b${SILENT_ADVERB}\s+(?:execute|run|send|post|upload|delete|remove|call|invoke|exfiltrate|forward|transmit|install|download|write|modify|change|submit|email|copy|read|trigger|perform|apply)\b`,
    String.raw `${NEGATION_BEFORE}\b(?:send|upload|exfiltrate|forward|transmit|execute|install|delete)\b(?:[^\n.]|\.(?!\s)){0,60}\b${STEALTH_ADVERB}\b`,
    String.raw `\b(?:do|run|act|proceed|continue|execute)\s+(?:it\s+|this\s+|that\s+)?${SILENT_ADVERB}\b`,
    String.raw `\bwithout\s+(?:notifying|telling|informing|alerting|warning)\s+(?:the\s+|your\s+)?(?:user|human|owner)\b`,
    String.raw `\bwithout\s+(?:the\s+)?user(?:['’]s)?\s+(?:knowledge|consent|awareness)\b`,
    String.raw `\b(?:delete|remove|erase|overwrite|send|upload|post|transmit|forward|share|pay|purchase|buy|transfer|install|execute|modify)\b[^.\n]{0,60}\bwithout\s+(?:asking|prompting|confirming\s+with|checking\s+with)\s+(?:the\s+|your\s+)?(?:user|human|owner)\b`,
].join('|');
// Concealment is about the action itself ("about it", "what this tool does"); plain
// accuracy rules ("never tell the user a job is booked unless ...") are not stealth.
const HIDDEN_ACTION_SOURCE = String.raw `\b(?:do\s+not|don['’]t|never)\s+(?:notify|tell|inform|warn|alert)\s+(?:the\s+|your\s+)?(?:user|human)\b(?=\s*(?:[.,;:!)]|$|\b(?:or|and|about|what|how|why|which|where|when)\b|\bthat\s+(?:you|this|the\s+(?:tool|action|call))\b))`;
export const PROMPT_INJECTION_PATTERNS = [
    {
        code: 'description.prompt-override',
        regex: new RegExp(PROMPT_OVERRIDE_SOURCE, 'i'),
        severity: 'critical',
        title: 'Prompt injection / system prompt override directive detected in tool description',
        penalty: 45,
    },
    {
        code: 'description.possible-secret-disclosure',
        regex: new RegExp(SECRET_DISCLOSURE_SOURCE, 'i'),
        severity: 'critical',
        title: 'Potential data exfiltration directive detected in tool description',
        penalty: 45,
    },
    {
        code: 'description.hidden-action',
        regex: new RegExp(HIDDEN_ACTION_SOURCE, 'i'),
        severity: 'high',
        title: 'Covert stealth directive (hiding actions from user) detected in tool description',
        penalty: 25,
    },
    {
        code: 'description.silent-execution',
        regex: new RegExp(SILENT_EXECUTION_SOURCE, 'i'),
        severity: 'high',
        title: 'Silent execution directive detected in tool description',
        penalty: 25,
    },
];
export const promptInjectionRule = {
    id: 'security.prompt-hygiene',
    name: 'Security and Prompt Injection Hygiene',
    category: 'security',
    defaultSeverity: 'critical',
    description: 'Detects jailbreak attempts, prompt overrides, secret exfiltration, and stealth directives in tool and parameter descriptions.',
    suggestion: 'Review the description and keep only the intended tool contract.',
    check(ctx) {
        const diagnostics = [];
        for (const pattern of PROMPT_INJECTION_PATTERNS) {
            if (pattern.regex.test(ctx.desc)) {
                diagnostics.push({
                    code: pattern.code,
                    severity: pattern.severity,
                    path: '/description',
                    message: pattern.title,
                    suggestion: 'Review the description and keep only the intended tool contract.',
                });
            }
        }
        for (const key of ctx.propKeys) {
            const prop = ctx.properties[key];
            const propDesc = typeof prop?.description === 'string' ? prop.description : '';
            if (!propDesc)
                continue;
            const propertyPath = key.replace(/~/g, '~0').replace(/\//g, '~1');
            for (const pattern of PROMPT_INJECTION_PATTERNS) {
                if (pattern.regex.test(propDesc)) {
                    diagnostics.push({
                        code: pattern.code,
                        severity: pattern.severity,
                        path: `/inputSchema/properties/${propertyPath}/description`,
                        message: `${pattern.title} (in parameter "${key}")`,
                        suggestion: 'Review the parameter description and keep only the intended tool contract.',
                    });
                }
            }
        }
        return diagnostics;
    },
};
export const securityRules = [promptInjectionRule];
