import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { plan } from './plan.mjs'

const read = file => JSON.parse(readFileSync(new URL(file,import.meta.url)))
const sample = () => read('./blueprint.json')
test('reproduces independently authored HG0 plan even after reversal',()=>{
  const b = sample()
  b.components.reverse()
  assert.deepEqual(plan(b).proposal,read('./hg0.json'))
  assert.equal(plan(b,1).review.strategy,'serial')
})
test('consuming coverage serializes the worker jobs',()=>{
  const b = sample()
  b.components[1].consumes.push('coverage')
  assert.deepEqual(plan(b).review.waves,[['dates'],['evidence'],['resolver']])
})
test('shared file keeps both tests under one owner',()=>{
  const b = sample()
  b.components[1].files.push(b.components[0].files[0])
  const result = plan(b)
  assert.deepEqual(result.review.waves,[['dates'],['resolver']])
  assert.deepEqual(result.review.assignments[0].criteria,['A1','A2'])
  assert.equal(result.review.assignments[0].writes.length,4)
  assert.equal(result.decisions.length,1)
})
for (const [name,change,reason] of [
  ['hold',(c,b)=>b.holds.push('owner'),/holds/],
  ['missing coverage',(c,b)=>b.required.push('A4'),/Uncovered/],
  ['unknown input',c=>c[0].consumes.push('other'),/Missing/],
  ['conflicting providers',c=>c[1].provides='coverage',/Ambiguous/],
  ['reserved path',c=>c[0].files.push(c[2].files[0]),/Reserved/],
  ['unsafe file',c=>c[0].files.push('../outside'),/Unsafe/],
  ['missing test',c=>c[1].proof={},/proof/],
  ['hidden cycle',c=>{
    c[0].files.push(c[1].files[0])
    c[0].consumes.push('grouping')
    c[1].consumes.push('coverage')
  },/cycle/]
]) test(name,()=>{
  const b = sample()
  change(b.components,b)
  assert.throws(()=>plan(b),reason)
})
