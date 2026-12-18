import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { brief, evaluate } from './architect.mjs'
import { trace } from './trace.mjs'

function sample() {
  const b = JSON.parse(readFileSync(new URL('./blueprint.json',import.meta.url)))
  const req = brief({mode:'draft',feature:b.feature,base:'a'.repeat(40),
    candidates:b.components.map(c=>({file:c.files[0]})),
    verification:b.components.map(c=>({matches:c.files.slice(1)})),
    holds:['Shared consumer']},{A1:'Intervals',A2:'Evidence',A3:'Resolution'})
  return evaluate(req,{status:'proposed',fingerprint:req.fingerprint,contract:b.contract,
    rationale:'Separate evaluators use frozen fixtures',integration:b.integration,
    components:b.components.map((c,i)=>({...c,interface:c.behavior,failureCase:'Missing evidence',
      consumer:i===2?'Atlas':'resolver',fixtures:{['A'+(i+1)]:[
        '1762–1764 vs 1763–1770 yields unknown','Unknown district retains empire','No edges yields unknown'
      ][i]}}))})
}
test('manual and provider reports retain gates without mutation',()=>{
  const review=sample()
  const before=structuredClone(review)
  const report=trace({estimatedUsd:0.03,review})
  assert.equal(report.status,'owner-review')
  assert.equal(report.estimatedUsd,0.03)
  assert.equal(report.rows.length,3)
  assert.deepEqual(report.rows,trace(review).rows)
  assert.deepEqual(report.holds,review.blueprint.holds)
  assert.deepEqual(review,before)
})
test('legacy replies show missing fields',()=>{
  const r=sample()
  const c=r.blueprint.components[0]
  delete c.fixtures
  delete c.consumer
  assert.deepEqual(trace(r).gaps[0].missing,['fixture','consumer'])
})
test('copied objective and orphan criterion are flagged',()=>{
  const r=sample()
  r.blueprint.components[0].proof.A1=' intervals '
  delete r.blueprint.components[1].proof.A2
  assert.deepEqual(trace(r).gaps.map(g=>g.missing),[['independent verification step'],['proof owner']])
})
test('two owners retain distinct evidence',()=>{
  const r=sample()
  r.blueprint.components[1].proof.A1='Check upstream result'
  assert.equal(trace(r).rows.length,4)
  assert.equal(trace(r).gaps[0].component,'evidence')
})
test('blocked stays blocked',()=>{
  const report=trace({review:{mode:'blocked',holds:['Who owns wiring?']}})
  assert.equal(report.status,'blocked')
  assert.deepEqual(report.rows,[])
})
test('malformed and unheld reports fail',()=>{
  assert.throws(()=>trace({}),/holds/)
  const r=sample()
  r.blueprint.required.pop()
  assert.throws(()=>trace(r),/criterion/)
  r.blueprint.holds=[]
  assert.throws(()=>trace(r),/holds/)
})
