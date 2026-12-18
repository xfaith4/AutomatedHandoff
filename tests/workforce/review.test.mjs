import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { review } from './review.mjs'

const sample = () => JSON.parse(readFileSync(new URL('./hg0.json',import.meta.url)))
const required = ['A1','A2','A3']
test('HG0 waves survive input reversal', () => {
  const p = sample()
  const first = review(p,required)
  assert.deepEqual(first.waves,[['dates','evidence'],['resolver']])
  p.packages.reverse()
  assert.deepEqual(review(p,required),first)
})
test('serial when coupled or capped', () => {
  const p = sample()
  assert.equal(review(p,required,1).strategy,'serial')
  p.packages[1].dependsOn.push('dates')
  assert.equal(review(p,required).strategy,'serial')
})
for (const [name,mutate,reason] of [
  ['cycle',p=>p[0].dependsOn.push('resolver'),/cycle/],
  ['missing',p=>p[0].id='other',/Missing dependency/],
  ['duplicate',p=>p[0].id='evidence',/Duplicate/],
  ['Windows alias',p=>p[1].writes.push('SRC\\history\\DATES.ts'),/Ownership/],
  ['prefix',p=>p[1].writes.push('src/history'),/Ownership/],
  ['coverage',p=>p[1].criteria=['A1'],/Uncovered criterion A2/],
  ['early integration',p=>p[2].dependsOn=['dates'],/Integrator/],
  ['two owners',p=>p[0].role='integrator',/one integrator/],
  ['empty check',p=>p[0].check=' ',/Invalid assignment/],
  ...['../outside','C:/x','/root','a:b','.git/config','x/NUL.txt'].map(
    path=>[path,p=>p[0].writes.push(path),/Unsafe/])
]) test(name,()=>{
  const plan = sample()
  mutate(plan.packages)
  assert.throws(()=>review(plan,required),reason)
})
test('execution refused',()=>{
  assert.throws(()=>review({...sample(),mode:'execute'},required),/header/)
})
