const { test } = require('node:test')
const assert = require('node:assert/strict')
const c = require('../core.cjs').createControl(require('../policy.json'))

test('GitHub form CRLF comments retain exact candidate binding', () => {
 const candidate={head:'1'.repeat(40),base:'2'.repeat(40),baseRef:'main'}
 const text=c.acceptanceText(candidate,5,1)+'\nRisk: ordinary\nReason: A reversible documentation wording clarification only.\nEvidence: Exact candidate checks passed using synthetic fixtures.\nLimits: No live customer journey or production release was exercised.\nRollback: Close the disposable candidate without merging it.\nSensitive effects: none.'
 const approval={state:'approved',user:{id:74408694,login:'ryan-voitiskis',type:'User'},environments:[{name:'software-merge-acceptance'}],comment:text.replaceAll('\n','\r\n')}
 assert.equal(c.validateAcceptance([approval],candidate,5,1,{lane:'ordinary'}).login,'ryan-voitiskis')
 assert.throws(()=>c.validateAcceptance([approval],candidate,5,2,{lane:'ordinary'}))
 assert.throws(()=>c.validateAcceptance([approval],{...candidate,head:'4'.repeat(40)},5,1,{lane:'ordinary'}))
})
