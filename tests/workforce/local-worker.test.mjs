import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { request, validate, inspect, execute } from './local-worker.mjs'

function setup(t) {
  const base=mkdtempSync(join(tmpdir(),'worker test '))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const root=join(base,'source'), audit=join(base,'audit')
  for(const dir of [root,audit,join(root,'one'),join(root,'one','deep'),join(root,'two')]) mkdirSync(dir)
  writeFileSync(join(root,'private.txt'),'private')
  const args=[JSON.stringify(request('TheShire','staging')),'TheShire','staging',root]
  return {root,audit,args}
}
test('preview is read only, audit omits names, claims cannot replay',t=>{
  const {root,audit,args}=setup(t)
  const before=readdirSync(root)
  const {digest}=inspect(...args)
  assert.deepEqual(readdirSync(audit),[])
  const result=execute(...args,audit,digest)
  assert.deepEqual(result.names,['one','two'])
  assert.deepEqual(readdirSync(root),before)
  assert(!readFileSync(join(audit,result.id+'.result.json'),'utf8').includes('"one"'))
  assert.throws(()=>execute(...args,audit,digest),{code:'EEXIST'})
})
test('wrong target, changed request and internal audit fail before claim',t=>{
  const {root,audit,args}=setup(t)
  const {digest}=inspect(...args)
  assert.throws(()=>execute(...args,root,digest),/outside/)
  assert.throws(()=>execute(...args,audit,'bad'),/digest/)
  assert.throws(()=>execute(args[0],args[1],args[2],join(root,'one'),audit,digest),/digest/)
  assert.deepEqual(readdirSync(audit),[])
})
test('junction or symlink is neither a scope nor a listed directory',t=>{
  const {root,audit,args}=setup(t)
  const link=join(root,'link')
  symlinkSync(audit,link,process.platform==='win32'?'junction':'dir')
  assert.throws(()=>inspect(...args.slice(0,3),link))
  assert.deepEqual(execute(...args,audit,inspect(...args).digest).names,['one','two'])
})
for(const [k,v] of Object.entries({operation:'shell',command:'echo',path:'other',worker:'other',scope:'other',
  version:2,id:'../escape',issuedAt:1001,expiresAt:1000})) test('reject '+k,()=>{
  assert.throws(()=>validate({...request('TheShire','staging',1000),[k]:v},'TheShire','staging',1000))
})
test('local CLI round trip',t=>{
  const {root,audit}=setup(t)
  const cli=fileURLToPath(new URL('./local-worker.mjs',import.meta.url))
  const call=(input,...args)=>{
    const r=spawnSync(process.execPath,[cli,...args],{input,encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  const raw=JSON.stringify(call('','request','staging'))
  const preview=call(raw,'preview','staging',root)
  const result=call(raw,'run','staging',root,audit,preview.digest)
  assert.equal(result.worker,hostname())
  assert.equal(result.count,2)
})
