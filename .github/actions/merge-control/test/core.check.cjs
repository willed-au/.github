const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createControl, fingerprint, validateControlSource } = require('../core.cjs')
const sha = n => String(n).repeat(40)
const candidate = { repository: 'willed-au/example', pr: 12, author: 74408694, head: sha(1), base: sha(2), baseRef: 'main', merge: sha(3) }
const policy = { repository: candidate.repository, repositoryId: 123, ownerTeamId: 21028971, branches: ['main', 'develop'], jobs: { main: ['control', 'main-ci'], develop: ['control', 'dev-ci'] }, ordinaryComponents: {} }
const c = createControl(policy)
const goodCI = { control: { result: 'success' }, 'main-ci': { result: 'success' }, 'dev-ci': { result: 'skipped' } }
const reviewer = { id: 90255025, login: 'gael55x', type: 'User' }
const review = { id: 1, user: reviewer, state: 'APPROVED', commit_id: candidate.head }
const sensitive = { lane: 'review-required' }
const ordinary = { lane: 'ordinary' }
const native = paths => [{ type: 'pull_request', parameters: { dismiss_stale_reviews_on_push: true, required_reviewers: [{ minimum_approvals: 1, reviewer: { id: 21028971, type: 'Team' }, file_patterns: ['**', ...paths.map(p => '!' + p)] }] } }]

for (const [parser, before, after] of [
  ['vue', '<template><footer class="px-4 text-sm">Legal text</footer></template>', '<template><footer class="px-6 text-base">Legal text</footer></template>'],
  ['astro', '---\nconst year = new Date().getFullYear();\n---\n<footer class="px-4 text-sm">Legal text {year}</footer>', '---\nconst year = new Date().getFullYear();\n---\n<footer class="px-6 text-base">Legal text {year}</footer>'],
]) {
  test(`${parser}: exact ordinary component permits only static presentation changes`, async () => {
    const path = `src/Footer.${parser}`
    const digest = await fingerprint(before, parser)
    assert.ok(digest)
    const control = createControl({ ...policy, ordinaryComponents: { [path]: { parser, fingerprints: [digest] } } })
    assert.equal((await control.classify([{ path, status: 'M', before, after }])).lane, 'ordinary')
    for (const changed of [after.replace('Legal text', 'Changed legal text'), after.replace('px-6', 'hidden'), after.replace('px-6', 'opacity-0'), after.replace('footer', 'button')]) {
      assert.equal((await control.classify([{ path, status: 'M', before, after: changed }])).lane, 'review-required')
    }
    for (const status of ['A', 'D', 'T']) assert.equal((await control.classify([{ path, status, before, after }])).lane, 'review-required')
    assert.equal((await control.classify([{ path, status: 'M', before, after }, { path: '.github/workflows/focused-merge.yml', status: 'M', before: 'old', after: 'new' }])).lane, 'review-required')
    assert.equal((await control.classify([{ path: 'src/Other.' + parser, status: 'M', before, after }])).lane, 'review-required')
    assert.equal((await control.classify([{ path, status: 'M', before: before.replace('Legal text', 'Unknown base'), after: after.replace('Legal text', 'Unknown base') }])).lane, 'review-required')
  })
}
test('missing, failed, cancelled and unexpected CI cannot satisfy the gate', () => {
  c.validateCI(goodCI, 'main')
  for (const result of ['failure', 'cancelled', 'skipped', 'neutral', undefined]) assert.throws(() => c.validateCI({ ...goodCI, 'main-ci': { result } }, 'main'))
  assert.throws(() => c.validateCI({ control: goodCI.control }, 'main'))
  assert.throws(() => c.validateCI({ ...goodCI, fake: { result: 'success' } }, 'main'))
  assert.throws(() => c.validateCI(goodCI, 'develop'))
})
test('sensitive and control changes require an exact-head non-author named owner', () => {
  assert.equal(c.validateReview([review], candidate, sensitive).reviewer, 'gael55x')
  assert.deepEqual(c.validateReview([], candidate, ordinary), { required: false })
  for (const replacement of [[], [{ ...review, commit_id: sha(4) }], [{ ...review, state: 'DISMISSED' }], [{ ...review, user: { ...reviewer, id: candidate.author, login: 'ryan-voitiskis' } }], [{ ...review, user: { ...reviewer, id: 999 } }], [{ ...review, user: { ...reviewer, type: 'Bot' } }]]) assert.throws(() => c.validateReview(replacement, candidate, sensitive))
  assert.throws(() => c.validateReview([review, { ...review, id: 2, state: 'DISMISSED' }], candidate, sensitive))
  assert.throws(() => c.validateReview([{ ...review, state: 'CHANGES_REQUESTED' }], candidate, ordinary))
  assert.equal(c.validateReview([review, { ...review, id: 2, state: 'COMMENTED' }], candidate, sensitive).reviewId, 1)
})
test('native review stays effective, including functional edits inside presentation paths', () => {
  const path = 'src/Footer.astro'
  const control = createControl({ ...policy, ordinaryComponents: { [path]: { parser: 'astro', fingerprints: [] } } })
  const files = [{ path, status: 'M', before: 'old', after: 'new' }]
  control.validateNativeReview(native([path]), files, 12, ordinary)
  assert.throws(() => control.validateNativeReview(native([path]), files, 12, sensitive), /merge-review-required/)
  assert.throws(() => control.validateNativeReview(native([]), files, 12, ordinary))
  assert.throws(() => control.validateNativeReview([], files, 12, ordinary))
  const marker = { path: '.github/merge-review-required/12.json', status: 'A', before: null, after: JSON.stringify({ version: 1, reason: 'This changes component behaviour and needs review.', nonce: 'f9309dd7-dc91-4cb3-8502-196bf5d395a1' }) }
  control.validateNativeReview(native([path]), [...files, marker], 12, sensitive)
  assert.throws(() => control.validateNativeReview(native([path]), [...files, { ...marker, status: 'M', before: marker.after }], 12, sensitive))
  assert.throws(() => control.validateNativeReview(native([path]), [...files, { ...marker, status: 'T' }], 12, sensitive))
  control.validateNativeReview(native([path]), [{ path: 'src/payments.ts', status: 'M' }], 12, sensitive)
})
test('owner acceptance binds exact candidate, base, run and attempt', () => {
  const approval = { state: 'approved', user: reviewer, environments: [{ name: 'software-merge-acceptance' }], comment: c.acceptanceText(candidate, 20, 1) + ' Synthetic evidence checked; no production deployment.' }
  assert.equal(c.validateAcceptance([approval], candidate, 20, 1).id, reviewer.id)
  for (const change of [{ state: 'skipped' }, { user: { ...reviewer, id: 999 } }, { comment: 'Approved' }, { environments: [{ name: 'production' }] }]) assert.throws(() => c.validateAcceptance([{ ...approval, ...change }], candidate, 20, 1))
  assert.throws(() => c.validateAcceptance([approval], { ...candidate, head: sha(4) }, 20, 1))
  assert.throws(() => c.validateAcceptance([approval], { ...candidate, base: sha(4) }, 20, 1))
  assert.throws(() => c.validateAcceptance([approval], candidate, 20, 2))
  assert.throws(() => c.validateAcceptance([approval, approval], candidate, 20, 1))
})
test('metadata-only edits keep candidate identity; changed heads, bases and merge trees fail', () => {
  const current = { number: 12, state: 'open', draft: false, user: { id: candidate.author }, head: { sha: candidate.head }, base: { sha: candidate.base, ref: candidate.baseRef }, merge_commit_sha: candidate.merge, title: 'Changed title' }
  c.currentCandidate(candidate, current)
  for (const replacement of [{ draft: true }, { state: 'closed' }, { head: { sha: sha(4) } }, { base: { sha: sha(4), ref: 'main' } }, { merge_commit_sha: sha(4) }]) assert.throws(() => c.currentCandidate(candidate, { ...current, ...replacement }))
  const proof = s => ({ sha: s, tree: { sha: sha(5) }, parents: [{ sha: candidate.base }, { sha: candidate.head }] })
  c.currentCandidate(candidate, { ...current, merge_commit_sha: sha(4) }, () => ({ tested: proof(candidate.merge), current: proof(sha(4)) }))
  assert.throws(() => c.currentCandidate(candidate, { ...current, merge_commit_sha: sha(4) }, () => ({ tested: proof(candidate.merge), current: { ...proof(sha(4)), tree: { sha: sha(6) } } })))
})
test('untrusted source or unrelated workflow evidence is rejected', () => {
  validateControlSource(sha(1), sha(1))
  assert.throws(() => validateControlSource(sha(1), sha(2)))
  const run = { id: 20, run_attempt: 1, event: 'pull_request', head_sha: candidate.head, path: '.github/workflows/focused-merge.yml' }
  c.workflowOrigin(run, candidate, 20, 1)
  for (const change of [{ event: 'push' }, { head_sha: sha(4) }, { path: '.github/workflows/fake.yml' }, { run_attempt: 2 }, { id: 21 }]) assert.throws(() => c.workflowOrigin({ ...run, ...change }, candidate, 20, 1))
})
