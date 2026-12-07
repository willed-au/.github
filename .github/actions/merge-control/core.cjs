const risk = require('./risk.cjs')
const { parse: parseVue } = require('@vue/compiler-sfc')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const OWNERS = Object.freeze({ 74408694: 'ryan-voitiskis', 90255025: 'gael55x', 36837072: 'rvalledorjr', 33534250: 'w33haa2' })
const SHA = /^[a-f0-9]{40}$/
const PRESENTATION_CLASS = /^(?:(?:p[xysetblr]?|m[xysetblr]?|gap(?:-[xy])?|space-[xy])-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5|4|5|6|7|8|9|10|11|12|14|16)|text-(?:xs|sm|base|lg|xl|2xl)|font-(?:normal|medium|semibold|bold)|text-(?:left|center|right))$/
const stripClasses = value => value.split(/\s+/).filter(x => x && !PRESENTATION_CLASS.test(x)).join(' ')
function inertAST(value, parser) {
  if (Array.isArray(value)) return value.map(x => inertAST(x, parser))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, child] of Object.entries(value)) {
    if (['loc', 'nameLoc', 'position'].includes(key)) continue
    out[key] = inertAST(child, parser)
  }
  if (parser === 'vue' && value.type === 6 && value.name === 'class' && value.value) out.value.content = stripClasses(value.value.content)
  if (parser === 'astro' && value.type === 'attribute' && value.kind === 'quoted' && value.name === 'class') {
    out.value = stripClasses(value.value)
    out.raw = JSON.stringify(out.value)
  }
  return out
}
async function presentationShape(source, parser) {
  if (typeof source !== 'string' || source.length > 1024 * 1024) return null
  try {
    if (parser === 'vue') {
      const parsed = parseVue(source), d = parsed.descriptor
      if (parsed.errors.length || !d.template?.ast || d.template.lang || d.template.src || d.styles.length || d.customBlocks.length) return null
      const block = v => v && { type: v.type, content: v.content, attrs: v.attrs }
      return { script: block(d.script), setup: block(d.scriptSetup), template: d.template.attrs, children: inertAST(d.template.ast.children, parser) }
    }
    if (parser === 'astro') {
      const { parse } = await import('@astrojs/compiler')
      const result = await parse(source)
      if (result.diagnostics?.some(x => x.severity === 1)) return null
      return inertAST(result.ast, parser)
    }
    return null
  } catch { return null }
}
async function fingerprint(source, parser) {
  const shape = await presentationShape(source, parser)
  return shape && createHash('sha256').update(JSON.stringify(shape)).digest('hex')
}
function createControl(policy) {
  if (!policy || !/^willed-au\/[A-Za-z0-9_.-]+$/.test(policy.repository) || !Number.isSafeInteger(policy.repositoryId) || !Array.isArray(policy.branches) || !policy.branches.length) throw new Error('Invalid independently protected repository policy')
  async function classify(files) {
    if (policy.ordinaryPaths) return risk.classify(policy, files)
    if (!Array.isArray(files) || !files.length) throw new Error('Complete nonempty change list required')
    const reasons = []
    for (const f of files) {
      if (!f || typeof f.path !== 'string' || /[\0\r\n]/.test(f.path)) throw new Error('Invalid changed path')
      const allowed = policy.ordinaryComponents?.[f.path]
      const before = allowed && await fingerprint(f.before, allowed.parser)
      const after = allowed && await fingerprint(f.after, allowed.parser)
      if (f.status !== 'M' || !allowed || !before || !allowed.fingerprints.includes(before) || before !== after || f.before === f.after) reasons.push(f.path)
    }
    return { lane: reasons.length ? 'review-required' : 'ordinary', reasons }
  }
  function identity(event, mergeSha) {
    const pr = event.pull_request
    if (event.repository?.id !== policy.repositoryId || event.repository?.full_name !== policy.repository || !Number.isSafeInteger(pr?.number) || !Number.isSafeInteger(pr.user?.id) || !policy.branches.includes(pr.base?.ref) || ![pr.head?.sha, pr.base?.sha, mergeSha].every(x => SHA.test(x || ''))) throw new Error('Unsupported or incomplete candidate identity')
    return { repository: policy.repository, pr: pr.number, author: pr.user.id, head: pr.head.sha, baseRef: pr.base.ref, base: pr.base.sha, merge: mergeSha }
  }
  function currentCandidate(expected, current, readMergeProof) {
    if (current.state !== 'open' || current.draft || current.number !== expected.pr || current.user?.id !== expected.author || current.head?.sha !== expected.head || current.base?.sha !== expected.base || current.base?.ref !== expected.baseRef || !SHA.test(current.merge_commit_sha || '')) throw new Error('Candidate changed, closed, draft, or retargeted; run fresh CI')
    const result = { tested: expected.merge, current: current.merge_commit_sha }
    if (current.merge_commit_sha === expected.merge) return result
    if (typeof readMergeProof !== 'function') throw new Error('Regenerated merge requires verified Git object evidence')
    const proof = readMergeProof(current.merge_commit_sha)
    const valid = (commit, sha) => commit?.sha === sha && SHA.test(commit?.tree?.sha || '') && commit.parents?.length === 2 && commit.parents[0]?.sha === expected.base && commit.parents[1]?.sha === expected.head
    if (!valid(proof?.tested, expected.merge) || !valid(proof?.current, current.merge_commit_sha) || proof.tested.tree.sha !== proof.current.tree.sha) throw new Error('Merge content or parents changed; run fresh CI')
    return { ...result, tree: proof.tested.tree.sha, parents: [expected.base, expected.head] }
  }
  function validateCI(needs, branch) {
    const expected = policy.jobs?.[branch]
    const all = [...new Set(Object.values(policy.jobs || {}).flat())].sort()
    if (!Array.isArray(expected) || !expected.length || !needs || !isDeepStrictEqual(Object.keys(needs).sort(), all)) throw new Error('Missing or invalid CI results')
    for (const job of all) if (needs[job]?.result !== (expected.includes(job) ? 'success' : 'skipped')) throw new Error(`CI evidence rejected for ${job}`)
  }
  function validateReview(reviews, candidate, classification) {
    if (!Array.isArray(reviews)) throw new Error('Missing review evidence')
    const latest = new Map()
    for (const r of [...reviews].sort((a, b) => a.id - b.id)) if (r.user?.type === 'User' && OWNERS[String(r.user.id)] === r.user.login && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) latest.set(r.user.id, r)
    if ([...latest.values()].some(r => r.state === 'CHANGES_REQUESTED')) throw new Error('Named-owner changes request remains unresolved')
    if (classification.lane === 'ordinary') return { required: false }
    if (classification.lane !== 'review-required') throw new Error('Unknown review classification')
    const approval = [...latest.values()].find(r => r.state === 'APPROVED' && r.commit_id === candidate.head && r.user.id !== candidate.author)
    if (!approval) throw new Error('Current non-author named-owner review is required')
    return { required: true, reviewId: approval.id, reviewer: approval.user.login, reviewerId: approval.user.id, commit: approval.commit_id }
  }
  function validateNativeReview(rules, files, pr, classification) {
    const exemptions = policy.ordinaryPaths || Object.keys(policy.ordinaryComponents || {}).sort()
    const patterns = ['**', ...exemptions.map(path => '!' + path)]
    if (!Array.isArray(rules) || !rules.some(rule => rule.type === 'pull_request' && rule.parameters?.dismiss_stale_reviews_on_push === true && rule.parameters.required_reviewers?.some(r => r.minimum_approvals >= 1 && r.reviewer?.id === policy.ownerTeamId && r.reviewer?.type === 'Team' && (isDeepStrictEqual(r.file_patterns, patterns) || (policy.ordinaryPaths && r.file_patterns?.[0] === '**' && r.file_patterns.slice(1).every(p => p.startsWith('!') && exemptions.some(e => risk.matches(p.slice(1), e))))))))
      throw new Error('Required native team review or stale dismissal is missing')
    const markerPath = `.github/merge-review-required/${pr}.json`
    const marker = files.find(file => file.path === markerPath)
    if (classification.lane === 'review-required' && files.every(file => policy.ordinaryPaths ? risk.exempt(policy, file.path) : exemptions.includes(file.path)))
      throw new Error(`Add ${markerPath} so GitHub enforces live non-author review for this functional change`)
    if (marker) {
      if (!['A', 'M'].includes(marker.status)) throw new Error('Review marker must be a regular added or modified file')
      const value = JSON.parse(marker.after)
      if (value.version !== 1 || typeof value.reason !== 'string' || value.reason.trim().length < 20 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.nonce || '')) throw new Error('Review marker requires a reason and fresh UUID')
      if (marker.status === 'M' && JSON.parse(marker.before).nonce === value.nonce) throw new Error('Review marker nonce was reused')
    }
    return { team: policy.ownerTeamId, patterns, staleDismissal: true }
  }
  function acceptanceText(candidate, run, attempt) { return `I accept ${candidate.head} onto ${candidate.baseRef}@${candidate.base}; run ${run}/${attempt}.` }
  function validateAcceptance(approvals, candidate, run, attempt, classification) {
    const prefix = acceptanceText(candidate, run, attempt)
    if (!Array.isArray(approvals)) throw new Error('Missing owner acceptance')
    const matching = approvals.filter(a => a.state === 'approved' && a.user?.type === 'User' && OWNERS[String(a.user.id)] === a.user.login && a.environments?.some(e => e.name === 'software-merge-acceptance') && typeof a.comment === 'string' && (a.comment.startsWith(prefix + ' ') || a.comment.startsWith(prefix + '\n') || a.comment.startsWith(prefix + '\r\n')) && a.comment.slice(prefix.length).trim().length >= 20)
    if (matching.length !== 1) throw new Error('One current named-owner acceptance with evidence and limitations is required')
    const assessment = policy.ordinaryPaths ? risk.validateAssessment(matching[0].comment, classification) : undefined
    return { id: matching[0].user.id, login: matching[0].user.login, statement: matching[0].comment, ...(assessment ? { assessment } : {}) }
  }
  function workflowOrigin(run, candidate, runId, attempt) {
    if (String(run.id) !== String(runId) || String(run.run_attempt) !== String(attempt) || run.event !== 'pull_request' || run.head_sha !== candidate.head || run.path !== '.github/workflows/focused-merge.yml') throw new Error('Workflow run does not identify the current candidate and attempt')
    return { repository: policy.repository, path: run.path, run: run.id, attempt: run.run_attempt }
  }
  function receipt(candidate, classification, owner, ci, source, review) {
    if (!SHA.test(source.sha || '') || source.repository !== policy.repository || source.path !== '.github/actions/merge-control/run.cjs' || !SHA.test(source.callerSha || '') || !source.caller?.startsWith(policy.repository + '/.github/workflows/focused-merge.yml@') || source.workflow?.path !== '.github/workflows/focused-merge.yml') throw new Error('Unexpected control source')
    const body = { version: 1, candidate, classification, owner, review, ci, source }
    return { ...body, digest: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
  }
  return { classify, identity, currentCandidate, validateCI, validateReview, validateNativeReview, acceptanceText, validateAcceptance, workflowOrigin, receipt }
}
function validateControlSource(expected, actual) { if (!SHA.test(expected || '') || actual !== expected) throw new Error('Unexpected executable control revision') }
module.exports = { OWNERS, createControl, fingerprint, presentationShape, validateControlSource }
