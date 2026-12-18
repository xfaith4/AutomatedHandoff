import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { brief, evaluate } from './architect.mjs'
import { plan } from './plan.mjs'

function sample() {
  const b = JSON.parse(readFileSync(new URL('./blueprint.json',import.meta.url)))
  const request = brief({mode:'draft',feature:b.feature,base:'a'.repeat(40),
    candidates:b.components.map(c=>({file:c.files[0]})),
    verification:b.components.map(c=>({matches:c.files.slice(1)})),
    holds:['Owner hold']},{A1:'Intervals',A2:'Evidence',A3:'Resolution'})
  const answer = {status:'proposed',fingerprint:request.fingerprint,contract:b.contract,
    rationale:'Separate evaluators use frozen fixtures',integration:b.integration,
    components:b.components.map(c=>({...c,interface:c.behavior,failureCase:'Missing evidence'}))}
  return {request,answer}
}
test('preview without clearing owner gate',()=>{
  const {request,answer}=sample()
  const result=evaluate(request,{...answer,holds:[]})
  assert.deepEqual(result.simulation.waves,[['dates','evidence'],['resolver']])
  assert.ok(result.blueprint.holds.includes('Owner hold'))
  assert.throws(()=>plan(result.blueprint),/holds/)
})
test('changed commit or criteria invalidate answer',()=>{
  const {request,answer}=sample()
  assert.throws(()=>evaluate(brief({...request.evidence,base:'b'.repeat(40)},request.criteria),answer),/Stale/)
  assert.throws(()=>evaluate(brief(request.evidence,{A1:'changed'}),answer),/Stale/)
})
test('questions remain blocked',()=>{
  const {request,answer}=sample()
  const result=evaluate(request,{...answer,status:'blocked',questions:['Which consumer?']})
  assert.deepEqual(result.holds,['Owner hold','Which consumer?'])
  assert.equal(result.blueprint,undefined)
})
for (const [name,change,error] of [
  ['invented file',c=>c[0].files.push('new.ts'),/Unsupported/],
  ['overlap',c=>c[1].files.push(c[0].files[0]),/Multiple owners/],
  ['missing criterion',c=>c[0].proof={A2:'other'},/Uncovered/],
  ['missing interface',c=>delete c[0].interface,/interface/],
  ['tests only',c=>c.forEach(item=>item.files.shift()),/implementation/],
  ['unknown capability',c=>c[0].consumes.push('unknown'),/Missing/]
]) test(name,()=>{
  const {request,answer}=sample()
  change(answer.components)
  assert.throws(()=>evaluate(request,answer),error)
})
