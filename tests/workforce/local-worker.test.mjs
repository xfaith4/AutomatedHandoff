import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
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

test('two simultaneous CLI runs can claim an ID only once',async t=>{
  const {root,audit}=setup(t)
  const raw=JSON.stringify(request(hostname(),'staging'))
  const {digest}=inspect(raw,hostname(),'staging',root)
  const run=()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./local-worker.mjs',import.meta.url)),
      'run','staging',root,audit,digest])
    let out='',err=''
    child.stdout.on('data',chunk=>out+=chunk)
    child.stderr.on('data',chunk=>err+=chunk)
    child.once('error',reject)
    child.once('close',code=>resolve({code,out,err}))
    child.stdin.end(raw)
  })
  const results=await Promise.all([run(),run()])
  assert.equal(results.filter(r=>r.code===0).length,1)
  const denied=results.find(r=>r.code===1)
  assert.equal(denied.out,'')
  assert.match(denied.err,/EEXIST/)
  assert.equal(readdirSync(audit).length,2)
})
test('failed oversized listing keeps claim and records no directory names',t=>{
  const {root,audit,args}=setup(t)
  for(let i=0;i<499;i++) mkdirSync(join(root,'private-'+i))
  const {digest}=inspect(...args)
  assert.throws(()=>execute(...args,audit,digest),/Directory limit/)
  assert.throws(()=>execute(...args,audit,digest),{code:'EEXIST'})
  const files=readdirSync(audit)
  assert.equal(files.length,2)
  assert(files.some(f=>f.endsWith('.failed.json')))
  for (const file of files) assert(!readFileSync(join(audit,file),'utf8').includes('private-'))
})
test('Windows PowerShell adapter acceptance', {skip:process.platform!=='win32'},()=>{
  const script=fileURLToPath(new URL('./Test-LocalWorker.ps1',import.meta.url))
  const result=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',script],
    {encoding:'utf8',timeout:60000})
  assert.equal(result.status,0,result.error?.message ?? result.stderr)
  const report=JSON.parse(result.stdout)
  assert.equal(report.status,'passed')
  assert.equal(report.cleaned,true)
  assert.equal(report.count,11)
})
