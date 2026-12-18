import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { draft } from './draft.mjs'
import { plan } from './plan.mjs'

function fixture(t,files) {
  const dir = mkdtempSync(join(tmpdir(),'draft test '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const git = (...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.org',
    '-c','commit.gpgSign=false','-c','core.hooksPath='+join(dir,'no-hooks'),...args],
    {cwd:dir,encoding:'utf8',env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))})
  git('init','-q')
  const road = '## Release 1\n> Status: active\n- [ ] [[A]] Add RepairModel\n    check: verify.ps1'
  for (const [k,v] of Object.entries({'ROADMAP.md':road,'verify.ps1':'function Test-Repair {}',...files}))
    writeFileSync(join(dir,k),v)
  git('add','.')
  git('commit','-qm','baseline')
  return {dir,git}
}
test('inferred symbol and use stay advisory, never assign checks or leak source lines',t=>{
  const {dir}=fixture(t,{'loop.ps1':'function Invoke-HandoffRepair { "CANARY" }\nInvoke-HandoffRepair',
    'app.test.js':'function repair(){}'})
  const d = draft(dir,'A')
  assert.deepEqual(d.candidates.map(c=>c.file),['loop.ps1'])
  assert.deepEqual(d.candidates[0].symbols[0].possibleUses,[2])
  assert.equal(d.verification[0].token,'verify.ps1')
  assert(!JSON.stringify(d).includes('CANARY'))
  assert.throws(()=>plan(d),/holds/)
})
test('multiple candidates require review and ignore dirty edits',t=>{
  const {dir,git}=fixture(t,{'one.ts':'export function repairItem(){}','two.js':'class RepairRecord {}'})
  const d = draft(dir,'A')
  assert.equal(d.candidates.length,2)
  assert.ok(d.holds.some(h=>h.includes('competing')))
  writeFileSync(join(dir,'one.ts'),'')
  const before=git('status','--porcelain')
  assert.deepEqual(draft(dir,'A',d.base),d)
  assert.equal(git('status','--porcelain'),before)
})
test('no evidence leaves scope empty',t=>{
  const {dir}=fixture(t,{})
  assert.deepEqual(draft(dir,'A').candidates,[])
  assert.throws(()=>draft(dir,'A','--help'),/SHA/)
  assert.throws(()=>draft(dir,'Z'),/Unknown milestone/)
})
