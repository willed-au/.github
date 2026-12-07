#!/usr/bin/env node
// This program and its dependencies must be checked out from the independently
// pinned control source. Candidate blobs are read as data, never checked out.
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const core = require('./core.cjs')
const policy = require('./policy.json')
const c = core.createControl(policy)
function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
}
function api(path) {
  return JSON.parse(
    execFileSync('gh', ['api', path], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
  )
}
function blob(sha, path) {
  return git('show', `${sha}:${path}`)
}
function files(base, head) {
  const entries = git(
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    `${base}...${head}`
  ).split('\0')
  entries.pop()
  if (entries.length % 2) throw new Error('Incomplete git change list')
  const result = []
  for (let i = 0; i < entries.length; i += 2) {
    const [status, path] = entries.slice(i, i + 2)
    if (!['M', 'A', 'D', 'T'].includes(status))
      throw new Error('Unsupported git change status')
    const mode = (sha) => git('ls-tree', sha, '--', path).split(' ')[0]
    const regular =
      (status === 'A' || mode(base) === '100644') &&
      (status === 'D' || mode(head) === '100644')
    result.push({
      path,
      status: regular ? status : 'T',
      before: status === 'A' ? null : blob(base, path),
      after: status === 'D' ? null : blob(head, path),
    })
  }
  return result
}
async function main() {
  core.validateControlSource(
    process.env.CONTROL_SOURCE_SHA,
    git('rev-parse', 'HEAD').trim()
  )
  const event = JSON.parse(
    fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')
  )
  const candidate = c.identity(event, process.env.CANDIDATE_MERGE_SHA)
  const current = () =>
    api(`repos/${candidate.repository}/pulls/${candidate.pr}`)
  const verifyCurrent = () =>
    c.currentCandidate(candidate, current(), (currentMerge) => ({
      tested: api(`repos/${candidate.repository}/git/commits/${candidate.merge}`),
      current: api(`repos/${candidate.repository}/git/commits/${currentMerge}`),
    }))
  const mergeValidation = verifyCurrent()
  // Fetch only immutable object IDs supplied by GitHub, not candidate commands.
  if (!process.env.GH_TOKEN) throw new Error('Read-only GitHub token required')
  execFileSync(
    'git',
    [
      'fetch',
      '--no-tags',
      'origin',
      candidate.base,
      candidate.head,
      candidate.merge,
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0:
          'AUTHORIZATION: basic ' +
          Buffer.from('x-access-token:' + process.env.GH_TOKEN).toString(
            'base64'
          ),
      },
    }
  )
  const parents = git('show', '-s', '--format=%P', candidate.merge)
    .trim()
    .split(' ')
  if (
    parents.length !== 2 ||
    parents[0] !== candidate.base ||
    parents[1] !== candidate.head
  )
    throw new Error('Merge candidate does not bind the exact base and PR head')
  const changed = files(candidate.base, candidate.head)
  const classification = await c.classify(changed)
  const nativeReview = c.validateNativeReview(api(`repos/${candidate.repository}/rules/branches/${candidate.baseRef}`), changed, candidate.pr, classification)
  const rawNeeds = JSON.parse(process.env.CI_NEEDS)
  if (process.argv[2] === 'accept') {
    if (rawNeeds.plan?.result !== 'success') throw new Error('Missing successful plan')
    delete rawNeeds.plan
  }
  const needs = rawNeeds
  c.validateCI(needs, candidate.baseRef)
  const source = {
    repository: policy.repository,
    path: '.github/actions/merge-control/run.cjs',
    sha: process.env.CONTROL_SOURCE_SHA,
    workflow: c.workflowOrigin(
      api(
        `repos/${candidate.repository}/actions/runs/${process.env.GITHUB_RUN_ID}`
      ),
      candidate,
      process.env.GITHUB_RUN_ID,
      process.env.GITHUB_RUN_ATTEMPT
    ),
    mergeValidation,
    nativeReview,
    caller: process.env.GITHUB_WORKFLOW_REF,
    callerSha: process.env.GITHUB_WORKFLOW_SHA,
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
  }
  const token = c.acceptanceText(
    candidate,
    process.env.GITHUB_RUN_ID,
    process.env.GITHUB_RUN_ATTEMPT
  )
  if (process.argv[2] === 'plan') {
    const plan = {
      candidate,
      classification,
      source,
      requiredAcceptance:
        token + '\nRisk: ' + classification.lane + '\nReason: Explain the actual effect and why this risk is appropriate.\nEvidence: Describe the observed behaviour and linked checks.\nLimits: State meaningful untested areas and unresolved issues.\nRollback: Explain how to reverse or disable this change.' + (classification.lane === 'ordinary' ? '\nSensitive effects: none.' : ''),
    }
    fs.writeFileSync(
      'merge-control-plan.json',
      JSON.stringify(plan, null, 2) + '\n'
    )
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `Candidate: ${candidate.head}\n\nTarget: ${candidate.baseRef}@${candidate.base}\n\nLane: ${classification.lane}\n\nIn the environment approval comment, copy this candidate-specific statement and replace the instruction with your own evidence and limitations:\n\n${plan.requiredAcceptance}\n\nThe named owner decides acceptance. Sensitive, mixed, unknown and control changes also require an exact-head non-author review from a named owner. The pinned acceptance job checks GitHub review records; no author declaration can waive it.\n`
    )
    return
  }
  if (process.argv[2] !== 'accept') throw new Error('Use plan or accept')
  const approvals = api(
    `repos/${candidate.repository}/actions/runs/${process.env.GITHUB_RUN_ID}/approvals`
  )
  const owner = c.validateAcceptance(
    approvals,
    candidate,
    process.env.GITHUB_RUN_ID,
    process.env.GITHUB_RUN_ATTEMPT,
    classification
  )
  const reviewPages = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', `repos/${candidate.repository}/pulls/${candidate.pr}/reviews?per_page=100`], { encoding: 'utf8' }))
  const review = c.validateReview(reviewPages.flat(), candidate, classification)
  source.mergeValidation = verifyCurrent()
  const receipt = c.receipt(candidate, classification, owner, needs, source, review)
  fs.writeFileSync(
    'merge-control-receipt.json',
    JSON.stringify(receipt, null, 2) + '\n'
  )
  // The PR receipt has no automatic Actions-retention expiry. This is also the
  // durable evidence copy for public repositories, whose artifacts cap at 90 days.
  execFileSync('gh', ['api', `repos/${candidate.repository}/issues/${candidate.pr}/comments`, '-f',
    'body=Focused merge acceptance (' + candidate.head + ')\n\n```json\n' + JSON.stringify(receipt, null, 2) + '\n```'],
    { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 })
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `Named-owner acceptance recorded for ${candidate.head}. Digest: ${receipt.digest}. Conditional review and named-owner acceptance verified; existing native protections remain applicable.\n`
  )
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { files }
