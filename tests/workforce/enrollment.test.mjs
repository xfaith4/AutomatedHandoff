import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { enrollment } from './enrollment.mjs'

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'local enrollment '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const state=join(dir,'state'),root=join(dir,'target')
  mkdirSync(state)
  mkdirSync(root)
  const keys=['issuer','owner'].map(name=>{
    const file=join(dir,name+'.pem')
    const {publicKey}=generateKeyPairSync('ed25519')
    writeFileSync(file,publicKey.export({format:'pem',type:'spki'}))
    return file
  })
  return [state,root,'staging',...keys]
}
test('read-only preview, exclusive save and pinned offline verification',t=>{
  const args=fixture(t)
  const p=enrollment('preview',...args)
  assert.deepEqual(readdirSync(args[0]),[])
  const saved=enrollment('save',...args,p.previewDigest)
  assert.deepEqual(enrollment('verify',args[0],saved.receipt),saved)
  assert.equal(saved.dispatchAllowed,false)
  assert.equal(saved.remoteIntake,false)
  assert.throws(()=>enrollment('save',...args,p.previewDigest),{code:'EEXIST'})
  const record=JSON.parse(readFileSync(join(args[0],'enrollment.json')))
  assert.equal(record.policy.enabled,false)
  assert.deepEqual(readdirSync(args[1]),[])
})
test('tampered policy and wrong receipt rejected',t=>{
  const a=fixture(t)
  const saved=enrollment('save',...a,enrollment('preview',...a).previewDigest)
  assert.throws(()=>enrollment('verify',a[0],'wrong'),/receipt/)
  const path=join(a[0],'enrollment.json')
  const r=JSON.parse(readFileSync(path))
  r.policy.enabled=true
  writeFileSync(path,JSON.stringify(r))
  assert.throws(()=>enrollment('verify',a[0],saved.receipt),/receipt/)
})
test('role swap or scope change invalidates preview',t=>{
  const a=fixture(t)
  const {previewDigest}=enrollment('preview',...a)
  a[2]='other'
  assert.throws(()=>enrollment('save',...a,previewDigest),/changed/)
  a[2]='staging'
  ;[a[3],a[4]]=[a[4],a[3]]
  assert.throws(()=>enrollment('save',...a,previewDigest),/changed/)
  assert.deepEqual(readdirSync(a[0]),[])
})
test('self approval key, private PEM and bundled keys rejected',t=>{
  const a=fixture(t)
  assert.throws(()=>enrollment('preview',...a.slice(0,4),a[3]),/Separate/)
  const pub=readFileSync(a[3],'utf8')
  for (const value of [pub+pub,generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'})]) {
    writeFileSync(a[3],value)
    assert.throws(()=>enrollment('preview',...a),/SPKI/)
  }
})
test('state inside target and linked root rejected',t=>{
  const a=fixture(t)
  assert.throws(()=>enrollment('preview',a[1],...a.slice(1)),/outside/)
  const alias=join(a[0],'alias')
  symlinkSync(a[1],alias,process.platform==='win32'?'junction':'dir')
  a[1]=alias
  assert.throws(()=>enrollment('preview',...a),/Linked/)
})
