import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { hostname, tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { enrollment } from './enrollment.mjs'
import { issuerBytes, verifiedIssuerContext, reconcile } from './local-authorization.mjs'
import { request } from './local-worker.mjs'
import { previewOnce, runOnce } from './local-handoff.mjs'

const signed=(key,bytes)=>sign(null,bytes,key.privateKey).toString('hex')
function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'handoff test '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const state=join(dir,'state'),root=join(dir,'target')
  mkdirSync(state)
  mkdirSync(root)
  mkdirSync(join(root,'private-name'))
  const issuer=generateKeyPairSync('ed25519'), owner=generateKeyPairSync('ed25519')
  const keys=[issuer,owner].map((key,i)=>{
    const path=join(dir,i+'.pem')
    writeFileSync(path,key.publicKey.export({type:'spki',format:'pem'}))
    return path
  })
  const args=[state,root,'fixture',...keys]
  const {receipt}=enrollment('save',...args,enrollment('preview',...args).previewDigest)
  const r=request(hostname(),'fixture')
  const envelope={request:r,signature:signed(issuer,issuerBytes(r))}
  const inputs=[state,receipt,envelope]
  const approval=signed(owner,previewOnce(...inputs).bytes)
  return {inputs,approval,issuer,owner,state,root,r,envelope}
}
test('offline handoff returns status only, binds audit and refuses replay',t=>{
  const {inputs,approval,state,root,r}=setup(t)
  const result=runOnce(...inputs,approval)
  assert.deepEqual(result,{version:1,id:r.id,status:'completed'})
  const read=suffix=>JSON.parse(readFileSync(join(state,r.id+suffix)))
  const claim=read('.claim.json'), receipt=read('.result.json')
  assert.match(claim.authorizationDigest,/^[a-f0-9]{64}$/)
  assert.equal(claim.authorizationDigest,receipt.authorizationDigest)
  const auth={id:r.id,status:'signatures-verified',authorizationDigest:claim.authorizationDigest}
  assert.equal(reconcile(auth,claim,receipt).status,'completed')
  assert.equal(reconcile(auth,claim,{...receipt,authorizationDigest:'wrong'}).status,'owner-review')
  assert.equal(receipt.count,1)
  assert.equal(JSON.parse(readFileSync(join(state,'enrollment.json'))).policy.enabled,false)
  assert.deepEqual(readdirSync(root),['private-name'])
  assert.throws(()=>runOnce(...inputs,approval),{code:'EEXIST'})
})
test('issuer and legacy owner signatures cannot substitute for local approval',t=>{
  const {inputs,issuer,owner,state,envelope}=setup(t)
  const {policy}=JSON.parse(readFileSync(join(state,'enrollment.json')))
  for (const sig of [signed(issuer,previewOnce(...inputs).bytes),
    signed(owner,verifiedIssuerContext(policy,envelope,hostname()))])
    assert.throws(()=>runOnce(...inputs,sig),/approval/)
  assert.deepEqual(readdirSync(state),['enrollment.json'])
})
test('fresh request requires new owner approval',t=>{
  const {inputs,issuer,approval,state}=setup(t)
  const r=request(hostname(),'fixture')
  inputs[2]={request:r,signature:signed(issuer,issuerBytes(r))}
  assert.throws(()=>runOnce(...inputs,approval),/approval/)
  assert.deepEqual(readdirSync(state),['enrollment.json'])
})
test('wrong receipt or altered scope fails before claim',t=>{
  const {inputs,approval,state,envelope}=setup(t)
  assert.throws(()=>runOnce(state,'wrong',envelope,approval),/receipt/)
  envelope.request.scope='other'
  assert.throws(()=>runOnce(...inputs,approval),/scope/)
  assert.deepEqual(readdirSync(state),['enrollment.json'])
})
