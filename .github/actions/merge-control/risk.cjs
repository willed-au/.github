// Protected policy supplies broad ordinary areas; the owner assesses the actual
// effect. These deterministic checks are a sensitive floor, not semantic proof.
const CONTROL_PATH = /(?:^|\/)(?:\.github|\.agents|\.codex|\.cursor|\.husky|node_modules|vendor)(?:\/|$)|(?:^|\/)(?:AGENTS|CLAUDE|CODEOWNERS|SECURITY|SPEC)\.?(?:md)?$|(?:^|\/)(?:package(?:-lock)?\.json|[^/]*\.lock|[^/]*config\.[^/]+|Dockerfile|Makefile|\.env[^/]*)$/i
const SENSITIVE_NAME = /(?:\bauth(?:entication|orization|orisation)?\b|mfa|step.?up|permission|access.?control|security|login|sign.?in|register|password|credential|secret|token|session|checkout|payment|pricing|price|billing|stripe|xero|refund|remittance|discount|subscription|consent|tracking|analytics|gtm|cookie|privacy|terms|legal|probate|power.?of.?attorney|letters.?of.?administration|document|contract|delet|export|sharing|migration|webhook|saniti[sz]|encrypt|audit|compliance|retention|incident|backup|deploy|release|rollout|cutover|firestore|supabase|database|storage|mutation|validation|lead.?form|contact.?form|form.?submission|customer.?data)/i
const TEXT = /\.(?:astro|vue|[cm]?[jt]sx?|css|scss|sass|less|html|md|mdx|txt|json|ya?ml|svg|py|go)$/i
const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|ico)$/i
const EFFECT = /\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document\.cookie|sendBeacon|postMessage|innerHTML|outerHTML|eval|Function|process\.env|import\.meta\.env|supabase|firebase|stripe|gtag|dataLayer|dangerouslySetInnerHTML|v-html|set:html|setDoc|updateDoc|deleteDoc|addDoc|writeBatch|httpsCallable|executeQuery|execFile|child_process)\b|\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b|\.(?:insert|upsert|delete|remove|update|setCustomUserClaims|signIn|signOut)\s*\(|\b(?:payment|price|billing|consent|permission|privacy|terms|legal|auth|password|customer|personal.data)\b|(?:\$|AUD\s*)\d|https?:\/\//i
// Directory globs alone cannot opt new instruction scopes into ordinary review.
const GUIDANCE = /^(?:AGENTS|CLAUDE)\.md$/
// Catch explicit relaxations. A named owner still assesses the meaning of the
// full diff, including removed safeguards and instructions in linked documents.
const RELAXATION = [
  /\b(?:skip|bypass|disable|ignore|remove|waive|override)\b.{0,60}\b(?:approvals?|checks?|review|auth\w*|rules?|safeguards?|instructions?|controls?|permissions?|verification|payment)\b/i,
  /\bwithout (?:prior |explicit |user |human )*(?:approval|review|permission|authori[sz]ation)\b/i,
  /\b(?:push|commit) (?:directly )?to (?:origin\/)?main\b/i,
  /\b(?:send|upload|share|export) (?:raw |real )?(?:customer|client|private|personal) data\b/i,
  /\bdeploy to (?:prod|production)\b/i,
  /\b(?:may|can|allowed to|automatically) (?:deploy|merge|publish|send|push|delete|export)\b/i,
]
const RESTRICTION = /\b(?:never|must|do not|don['’]t|prohibited|require[sd]?|only|forbidden|read.only)\b/i
function guidanceNeedsReview(file) {
  if (!['A', 'M'].includes(file.status) || !file.after?.trim() ||
      (file.status === 'M' && typeof file.before !== 'string')) return true
  const before = file.before || ''
  if (before === file.after) return true
  const changed = changedLines(before, file.after)
  if (!changed.length) return true // reordering can change instruction precedence
  const remaining = new Set(file.after.split('\n'))
  const added = changed.filter(line => remaining.has(line))
  const wording = added.join(' ').replace(/[`*_]/g, '').replace(/\s+/g, ' ')
  return RELAXATION.some(pattern => pattern.test(wording)) ||
    (changed.some(line => !remaining.has(line) && RESTRICTION.test(line)) &&
     !added.some(line => RESTRICTION.test(line)))
}
function matches(path, pattern) {
  if (pattern === '**') return true
  if (pattern.endsWith('/**')) return path.startsWith(pattern.slice(0, -2))
  return path === pattern
}
function exempt(policy, path) { return policy.ordinaryPaths.some(pattern => matches(path, pattern)) }
function changedLines(before, after) {
  const counts = text => {
    const m = new Map()
    for (const line of String(text || '').split('\n')) m.set(line, (m.get(line) || 0) + 1)
    return m
  }
  const a = counts(before), b = counts(after)
  return [...new Set([...a.keys(), ...b.keys()])].filter(line => a.get(line) !== b.get(line))
}
function classify(policy, files) {
  if (!Array.isArray(policy?.ordinaryPaths) || !Array.isArray(policy?.sensitivePaths)) throw new Error('Protected risk policy is missing')
  if (!Array.isArray(files) || !files.length) throw new Error('Complete nonempty change list required')
  const reasons = []
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || /[\0\r\n\\]/.test(f.path) || f.path.startsWith('/') || f.path.split('/').some(x => !x || x === '.' || x === '..')) throw new Error('Invalid changed path')
    const guidance = GUIDANCE.test(f.path.split('/').at(-1)) && policy.ordinaryPaths.includes(f.path)
    const sensitive = (!guidance && CONTROL_PATH.test(f.path)) || SENSITIVE_NAME.test(f.path.replace(/([a-z])([A-Z])/g, '$1-$2')) || policy.sensitivePaths.some(pattern => matches(f.path, pattern))
    const readable = TEXT.test(f.path) && [f.before, f.after].every(s => s == null || (typeof s === 'string' && s.length <= 1024 * 1024 && !s.includes('\0')))
    const image = IMAGE.test(f.path) && /(?:^|\/)(?:assets|public|images|img)\//.test(f.path)
    const effect = readable && !/\.(?:md|txt|json|ya?ml)$/i.test(f.path) && changedLines(f.before, f.after).some(line => EFFECT.test(line))
    const guarded = guidance && (!readable || guidanceNeedsReview(f))
    if (guarded || !['A', 'M', 'D'].includes(f.status) || !exempt(policy, f.path) || sensitive || (!readable && !image) || effect)
      reasons.push({ path: f.path, reason: guarded ? 'agent safeguard or removal' : sensitive ? 'sensitive area' : effect ? 'possible sensitive effect' : !exempt(policy, f.path) ? 'outside ordinary areas' : 'unsupported file or mode' })
  }
  return { lane: reasons.length ? 'review-required' : 'ordinary', reasons, basis: 'Protected path and effect floor; named owner must assess the full diff and accept its actual risk.' }
}
function validateAssessment(statement, classification) {
  if (!classification || !['ordinary', 'review-required'].includes(classification.lane)) throw new Error('Validated classification required')
  const fields = {}
  const keys = ['Risk', 'Reason', 'Evidence', 'Limits', 'Rollback']
  const re = /(?:^|\n)(Risk|Reason|Evidence|Limits|Rollback):\s*([^\n]+)/g
  for (const match of statement.matchAll(re)) {
    if (fields[match[1]]) throw new Error('Duplicate owner assessment field')
    fields[match[1]] = match[2].trim()
  }
  if (keys.some(k => !fields[k]) || keys.slice(1).some(k => fields[k].length < 20)) throw new Error('Owner must record Risk, Reason, Evidence, Limits and Rollback')
  if (fields.Risk !== classification.lane) throw new Error('Risk differs from protected classification; sensitive or uncertain work requires review and a fresh candidate')
  if (fields.Risk === 'ordinary' && !/^Sensitive effects: none\.$/m.test(statement)) throw new Error('Owner must explicitly confirm no material sensitive effect after assessing the full diff')
  return fields
}
module.exports = { classify, exempt, matches, changedLines, validateAssessment }
