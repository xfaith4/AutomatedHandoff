import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brief, evaluate } from './architect.mjs'
import { draft } from './draft.mjs'
import { prepare, recordDecision } from './approval.mjs'
import { approvedPlan } from './approved-plan.mjs'

const cli=fileURLToPath(new URL('./approved-plan.mjs',import.meta.url))
import { rehearse } from './laboratory.mjs'
import { readiness } from './readiness.mjs'
function fixture(t,repeatObjective=false) {
  const root=mkdtempSync(join(tmpdir(),'approved plan '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const repo=join(root,'target'), history=join(root,'history')
  mkdirSync(history)
  mkdirSync(join(repo,'src/history'),{recursive:true})
  mkdirSync(join(repo,'tests'))
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.org',
    '-c','commit.gpgSign=false','-c','core.hooksPath='+join(root,'no-hooks'),...args],
    {cwd:repo,encoding:'utf8',env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))})
  const b=JSON.parse(readFileSync(new URL('./blueprint.json',import.meta.url)))
  const files=b.components.flatMap(c=>c.files)
  for (const file of files) writeFileSync(join(repo,file),'// fixture')
  writeFileSync(join(repo,'ROADMAP.md'),'## Release 1\n> Status: active\n- [ ] [[HG0]] Edit '+files.join(' '))
  git('init','-q')
  git('add','.')
  git('commit','-qm','fixture')
  const criteria={A1:'Intervals',A2:'Evidence',A3:'Resolution'}
  const req=brief(draft(repo,'HG0'),criteria)
  if (repeatObjective) b.components[0].proof.A1=b.components[0].behavior
  const report=evaluate(req,{status:'proposed',fingerprint:req.fingerprint,contract:b.contract,
    rationale:'Two independent evaluators',integration:b.integration,
    components:b.components.map((c,i)=>({...c,interface:c.behavior,failureCase:'Missing evidence',
      consumer:i===2?'Atlas':'resolver',fixtures:{['A'+(i+1)]:['partial interval','missing district','empty input'][i]}}))})
  const template=prepare(report,req)
  const decision=structuredClone(template)
  decision.owner='Fixture'
  decision.extractionDecision='No extraction'
  for (const d of decision.decisions) d.resolution='Synthetic case reviewed'
  const receipt=recordDecision(history,template,decision,'first')
  const args=[repo,'HG0',join(root,'criteria.json'),join(root,'review.json'),history,receipt.hash]
  writeFileSync(args[2],JSON.stringify(criteria))
  writeFileSync(args[3],JSON.stringify({review:report}))
  return {args,git,template,decision,report}
}

test('CLI produces bounded assignments without modifying checkout or review',t=>{
  const {args,git}=fixture(t)
  const before=readFileSync(args[3],'utf8')
  const output=JSON.parse(execFileSync(process.execPath,[cli,...args],{encoding:'utf8'}))
  assert.deepEqual(output.waves,[['dates','evidence'],['resolver']])
  assert.equal(output.mode,'planning-only')
  assert.equal(output.assignments[0].approval.hash,args[5])
  assert.equal(output.assignments[0].acceptance[0].fixture,'partial interval')
  assert.deepEqual(output.assignments[2].dependsOn,['dates','evidence'])
  assert.equal(output.assignments[2].wave,2)
  assert.equal(approvedPlan(...args,1).strategy,'serial')
  assert.equal(git('status','--porcelain'),'')
  assert.equal(readFileSync(args[3],'utf8'),before)
})
test('superseded receipt emits no plan',t=>{
  const {args,template,decision}=fixture(t)
  const next=recordDecision(args[4],template,decision,args[5])
  const failed=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'})
  assert.equal(failed.status,1)
  assert.equal(failed.stdout,'')
  assert.match(failed.stderr,/superseded/)
  args[5]=next.hash
  assert.equal(approvedPlan(...args).approval.version,2)
})
test('changed baseline invalidates plan',t=>{
  const {args,git}=fixture(t)
  git('commit','--allow-empty','-qm','new HEAD')
  assert.throws(()=>approvedPlan(...args),/Stale/)
})
test('changed review invalidates approval',t=>{
  const {args,report}=fixture(t)
  report.blueprint.components[0].interface='Changed'
  writeFileSync(args[3],JSON.stringify(report))
  assert.throws(()=>approvedPlan(...args),/stale/)
})
test('invalid worker cap and internal history fail closed',t=>{
  const {args}=fixture(t)
  assert.throws(()=>approvedPlan(...args,0),/limit/)
  args[4]=args[0]
  assert.throws(()=>approvedPlan(...args),/external/)
})

const limits=()=>JSON.parse(readFileSync(new URL('./hg0.limits.json',import.meta.url)))
test('exact ceilings, stable identity, compact snapshot and no execution',t=>{
  const {args,git}=fixture(t)
  const r=readiness(...args,limits())
  assert.deepEqual(r,readiness(...args,limits()))
  assert.equal(r.status,'plan-ready')
  assert.equal(r.dispatchAllowed,false)
  assert.equal(r.budget.allocatedUsdCents,1000)
  assert.equal(r.budget.spentUsdCents,null)
  assert.deepEqual(r.waves,[['dates','evidence'],['resolver']])
  assert.equal(r.assignments[2].status,'waiting')
  assert(!JSON.stringify(r).includes('src/history'))
  assert.equal(git('status','--porcelain'),'')
})
test('blocked CLI emits decisions without waves and exit 2',t=>{
  const {args}=fixture(t)
  const policy={...limits(),maxUsdCents:999,maxSessions:4}
  const file=join(args[4],'limits.json')
  writeFileSync(file,JSON.stringify(policy))
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('readiness.mjs',import.meta.url)),...args,file],{encoding:'utf8'})
  assert.equal(result.status,2)
  const r=JSON.parse(result.stdout)
  assert.deepEqual(r.waves,[])
  assert.deepEqual(r.decisions.map(d=>d.code),['budget','sessions'])
  assert.deepEqual(r.decisions,readiness(...args,policy).decisions)
  assert.notEqual(r.planId,readiness(...args,limits()).planId)
  assert(r.assignments.every(a=>a.status==='held'))
})
test('repeated objective needs independent check',t=>{
  const {args}=fixture(t,true)
  const r=readiness(...args,limits())
  assert.equal(r.decisions[0].code,'check')
  assert.equal(r.decisions[0].criterion,'A1')
})
test('reject missing, surplus, fractional, negative and unsafe allocations',t=>{
  const {args}=fixture(t)
  for (const edit of [a=>delete a.dates,a=>a.extra=a.dates,a=>a.dates.sessions=0.5,
    a=>a.dates.usdCents=-1,a=>a.dates.usdCents=Number.MAX_SAFE_INTEGER]) {
    const policy=limits()
    edit(policy.allocations)
    assert.throws(()=>readiness(...args,policy),/allocation|overflow|assignment IDs/)
  }
})
test('stale receipt cannot be used to build a summary',t=>{
  const {args,git}=fixture(t)
  git('commit','--allow-empty','-qm','new baseline')
  assert.throws(()=>readiness(...args,limits()),/Stale/)
})

test('rehearsal copies only approved blobs and cleans isolated state',async t=>{
  const {args,git}=fixture(t)
  const repo=args[0]
  git('remote','add','origin','https://example.invalid/never-contact')
  const original=join(repo,'src/history/dates.ts')
  writeFileSync(original,'dirty canary')
  writeFileSync(join(repo,'.env'),'private canary')
  const before=git('status','--porcelain')
  let captured
  const summary=await rehearse(args,limits(),jobs=>{
    captured=jobs
    assert.equal(jobs.length,3)
    for (const job of jobs) {
      assert.deepEqual(readdirSync(job.workspace).sort(),['src','tests'])
      assert.deepEqual(readdirSync(join(job.workspace,'src/history')),[job.id+'.ts'])
      assert.equal(readFileSync(join(job.workspace,'src/history',job.id+'.ts'),'utf8'),'// fixture')
      assert.equal(JSON.parse(readFileSync(join(job.state,'fixture.json'))).synthetic,true)
      assert.equal(JSON.parse(readFileSync(join(job.state,'job.json'))).id,job.id)
    }
    writeFileSync(join(jobs[0].workspace,'src/history/dates.ts'),'local only')
    writeFileSync(join(jobs[0].state,'marker'),'local only')
    assert(!existsSync(join(jobs[1].state,'marker')))
    assert.equal(readFileSync(original,'utf8'),'dirty canary')
  })
  assert(summary.cleaned)
  assert.equal(summary.dispatchAllowed,false)
  assert(captured.every(j=>!existsSync(j.workspace) && !existsSync(j.state)))
  assert.equal(git('status','--porcelain'),before)
  assert.equal(git('remote','get-url','origin').trim(),'https://example.invalid/never-contact')
})
test('cleanup on interrupted observation preserves sibling canary',async t=>{
  const {args}=fixture(t)
  const parent=join(args[4],'temp')
  mkdirSync(parent)
  writeFileSync(join(parent,'keep'),'canary')
  await assert.rejects(rehearse(args,limits(),async()=>{throw Error('cancelled')},parent),/cancelled/)
  assert.deepEqual(readdirSync(parent),['keep'])
})
test('reject internal temp, stale receipt and blocked plan before provisioning',async t=>{
  const {args}=fixture(t)
  const never=()=>assert.fail('unexpected provision')
  await assert.rejects(rehearse(args,limits(),never,args[0]),/external/)
  await assert.rejects(rehearse(args,{...limits(),maxSessions:1},never),/blocked/)
  args[5]='wrong'
  await assert.rejects(rehearse(args,limits(),never),/superseded/)
})
test('lab CLI outputs summary only',t=>{
  const {args}=fixture(t)
  const policy=join(args[4],'limits.json')
  writeFileSync(policy,JSON.stringify(limits()))
  const output=execFileSync(process.execPath,[fileURLToPath(new URL('laboratory.mjs',import.meta.url)),...args,policy],{encoding:'utf8'})
  assert.equal(JSON.parse(output).jobs.length,3)
  assert(!output.includes(args[0]))
})
