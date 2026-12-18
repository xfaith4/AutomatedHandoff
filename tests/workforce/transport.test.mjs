import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inspectFixture } from './transport.mjs'

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'transport test '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.org',
    '-c','commit.gpgSign=false','-c','core.autocrlf=false','-c','core.hooksPath='+join(dir,'no-hooks'),...args],
    {cwd:dir,encoding:'utf8',env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))})
  git('init','-q')
  mkdirSync(join(dir,'tests/workforce'),{recursive:true})
  const file=join(dir,'tests/workforce/transport-fixture.json')
  const original=readFileSync(new URL('./transport-fixture.json',import.meta.url),'utf8').replaceAll('\r\n','\n')
  function commit(data) {
    writeFileSync(file,data)
    git('add','.')
    git('commit','-qm','simulation')
    return git('rev-parse','HEAD').trim()
  }
  return {dir,file,original,commit,sha:commit(original),git}
}
test('pinned replay ignores dirty files and reports only synthetic totals',t=>{
  const {dir,file,sha,git}=setup(t)
  writeFileSync(file,'private')
  const before=git('status','--porcelain')
  const r=inspectFixture(dir,sha)
  assert.deepEqual(r.counts,{'owner-review':1,expired:1,completed:1})
  assert.equal(r.duplicates,1)
  assert.equal(r.dispatchAllowed,false)
  assert.equal(r.remoteIntake,false)
  assert.equal(git('status','--porcelain'),before)
})
test('reject even valid JSON with additional fields',t=>{
  const {dir,original,commit,sha}=setup(t)
  const changed=commit(JSON.stringify({...JSON.parse(original),extra:true},null,2)+'\n')
  assert.throws(()=>inspectFixture(dir,changed),/Unexpected fixture/)
  assert.equal(inspectFixture(dir,sha).commit,sha)
})
test('reject branch names, options, abbreviated SHAs and tree objects',t=>{
  const {dir,sha,git}=setup(t)
  for (const ref of ['HEAD','--help',sha.slice(0,10),git('rev-parse','HEAD^{tree}').trim()])
    assert.throws(()=>inspectFixture(dir,ref))
})
