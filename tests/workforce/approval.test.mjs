import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { brief, evaluate } from './architect.mjs'
import { prepare, recordDecision, verify } from './approval.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

function sample(t) {
  const b = JSON.parse(readFileSync(new URL('./blueprint.json',import.meta.url)))
  const req = brief({mode:'draft',feature:b.feature,base:'a'.repeat(40),
    candidates:b.components.map(c=>({file:c.files[0]})),
    verification:b.components.map(c=>({matches:c.files.slice(1)})),
    holds:['Shared consumer']},{A1:'Intervals',A2:'Evidence',A3:'Resolution'})
  const review=evaluate(req,{status:'proposed',fingerprint:req.fingerprint,contract:b.contract,
    rationale:'Separate evaluators use frozen fixtures',integration:b.integration,
    components:b.components.map((c,i)=>({...c,interface:c.behavior,failureCase:'Missing evidence',
      consumer:i===2?'Atlas':'resolver',fixtures:{['A'+(i+1)]:[
        '1762–1764 vs 1763–1770 yields unknown','Unknown district retains empire','No edges yields unknown'
      ][i]}}))})
  const dir=mkdtempSync(join(tmpdir(),'approval-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const template=prepare({review},req)
  const decision=structuredClone(template)
  decision.owner='Test owner'
  decision.extractionDecision='Keep existing module'
  for (const d of decision.decisions) d.resolution='Reviewed against fixture'
  return {dir,review,req,template,decision}
}

test('freeze and supersede without overwriting history',t=>{
  const {dir,template,decision}=sample(t)
  const one=recordDecision(dir,template,decision,'first')
  assert.equal(verify(dir,template,one.hash).version,1)
  assert.throws(()=>recordDecision(dir,template,decision,'first'),/current/)
  decision.extractionDecision='Defer extraction'
  const two=recordDecision(dir,template,decision,one.hash)
  assert.equal(verify(dir,template,two.hash).version,2)
  assert.throws(()=>verify(dir,template,one.hash),/superseded/)
  writeFileSync(join(dir,'approval-1.json'),JSON.stringify({...one,hash:'tampered'}))
  assert.throws(()=>verify(dir,template,two.hash),/Broken/)
})
test('edited blueprint invalidates receipt',t=>{
  const {dir,template,decision,review,req}=sample(t)
  const receipt=recordDecision(dir,template,decision,'first')
  review.blueprint.components[0].behavior='Changed behavior'
  assert.throws(()=>verify(dir,prepare(review,req),receipt.hash),/stale/)
})
test('new baseline invalidates review',t=>{
  const {req,review}=sample(t)
  const next=brief({...req.evidence,base:'b'.repeat(40)},req.criteria)
  assert.throws(()=>prepare(review,next),/Stale/)
})
test('cannot strip original holds',t=>{
  const {req,review}=sample(t)
  review.blueprint.holds.shift()
  assert.throws(()=>prepare(review,req),/differs/)
})
test('missing evidence blocks freeze',t=>{
  const {req,review}=sample(t)
  delete review.blueprint.components[0].fixtures
  assert.throws(()=>prepare(review,req),/missing evidence/)
})
test('all resolutions required',t=>{
  const {dir,template,decision}=sample(t)
  decision.decisions[0].resolution=' '
  assert.throws(()=>recordDecision(dir,template,decision,'first'),/required/)
  decision.decisions.shift()
  assert.throws(()=>recordDecision(dir,template,decision,'first'),/exact/)
})
