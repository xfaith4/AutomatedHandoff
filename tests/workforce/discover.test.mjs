import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discover } from './discover.mjs'

function fixture(t,files) {
  const dir = mkdtempSync(join(tmpdir(),'foreman test '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const git = (...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.org',
    '-c','commit.gpgSign=false','-c','core.hooksPath='+join(dir,'no-hooks'),...args],
    {cwd:dir,encoding:'utf8',env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))})
  git('init','-q')
  for (const [k,v] of Object.entries(files)) writeFileSync(join(dir,k),v)
  git('add','.')
  git('commit','-qm','baseline')
  return {dir,git}
}

test('shared PowerShell module and source lines',t=>{
  const {dir}=fixture(t,{'a.ps1':'# header\n. "$PSScriptRoot\\base.ps1"',
    'b.ps1':'Import-Module "$PSScriptRoot/base.ps1"','base.ps1':'# common'})
  const node = discover(dir).components.find(c=>c.file==='base.ps1')
  assert.equal(node.shared,true)
  assert.deepEqual(node.consumers,[{file:'a.ps1',line:2},{file:'b.ps1',line:1}])
})
test('pinned snapshot survives dirty worktree and later commit',t=>{
  const {dir,git}=fixture(t,{'main.ts':"import './lib'",'lib.ts':''})
  const first=discover(dir)
  assert.equal(first.components[1].dependencies[0].file,'lib.ts')
  writeFileSync(join(dir,'main.ts'),'changed')
  writeFileSync(join(dir,'extra.js'),'')
  const before=git('status','--porcelain')
  assert.deepEqual(discover(dir),first)
  assert.equal(git('status','--porcelain'),before)
  git('commit','-qam','later')
  assert.deepEqual(discover(dir,first.base),first)
  assert.notEqual(discover(dir).base,first.base)
})
test('no script execution or secret content',t=>{
  const {dir}=fixture(t,{'package.json':JSON.stringify({scripts:{test:'touch marker # CANARY'}}),
    'secrets.ts':'CANARY','file.js':'const secret = "CANARY"'})
  const report=discover(dir)
  assert.deepEqual(report.checks,[{file:'package.json',script:'test'}])
  assert.equal(existsSync(join(dir,'marker')),false)
  assert.equal(report.skipped,1)
  assert(!JSON.stringify(report).includes('CANARY'))
})
test('uncertainty retained and options refused',t=>{
  const {dir}=fixture(t,{'a.js':"import './lib'\nimport './missing'\nimport(variable)",
    'lib.ts':'','lib.js':''})
  assert.deepEqual(discover(dir).findings.map(x=>x.reason),['ambiguous','missing or excluded','unresolved syntax'])
  assert.throws(()=>discover(dir,'--help'),/full SHA/)
})
