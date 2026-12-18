import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { hostname, tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { enrollment, policyBytes, updatePolicy, exclusive } from './enrollment.mjs'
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

function changePolicy(s,change,key=s.owner) {
  const [dir,receipt]=s.inputs
  const signature=signed(key,policyBytes(dir,receipt,change))
  const next=updatePolicy(dir,receipt,change,signature)
  s.inputs[1]=next.receipt
  return next
}
const publicPem=pair=>pair.publicKey.export({type:'spki',format:'pem'})
test('cancel survives reload and blocks an earlier approval',t=>{
  const s=setup(t)
  const old=[...s.inputs]
  changePolicy(s,{action:'cancel',id:s.r.id})
  assert.throws(()=>runOnce(...old,s.approval),/receipt/)
  assert.throws(()=>runOnce(...s.inputs,s.approval),/Cancelled/)
  assert.equal(readdirSync(s.state).some(f=>f.endsWith('.claim.json')),false)
})
test('issuer and owner rotations require fresh signatures and forbid key reuse',t=>{
  const s=setup(t)
  const issuer=generateKeyPairSync('ed25519'),owner=generateKeyPairSync('ed25519')
  changePolicy(s,{action:'rotate',role:'issuer',publicKey:publicPem(issuer)})
  assert.throws(()=>runOnce(...s.inputs,s.approval),/Signature/)
  s.envelope.signature=signed(issuer,issuerBytes(s.r))
  const previous=signed(s.owner,previewOnce(...s.inputs).bytes)
  changePolicy(s,{action:'rotate',role:'owner',publicKey:publicPem(owner)})
  assert.throws(()=>runOnce(...s.inputs,previous),/approval/)
  assert.throws(()=>changePolicy(s,{action:'revoke'}),/signature/)
  assert.throws(()=>changePolicy(s,{action:'rotate',role:'issuer',publicKey:publicPem(s.issuer)},owner),/Reused/)
  const approval=signed(owner,previewOnce(...s.inputs).bytes)
  assert.equal(runOnce(...s.inputs,approval).status,'completed')
})
test('revocation is terminal and cannot be authorized by issuer',t=>{
  const s=setup(t)
  assert.throws(()=>changePolicy(s,{action:'revoke'},s.issuer),/signature/)
  assert.equal(changePolicy(s,{action:'revoke'}).revoked,true)
  assert.throws(()=>previewOnce(...s.inputs),/revoked/)
  assert.throws(()=>runOnce(...s.inputs,s.approval),/revoked/)
  assert.throws(()=>changePolicy(s,{action:'cancel',id:s.r.id}),/revoked/)
})
test('lock prevents simultaneous handoff and policy writes',t=>{
  const s=setup(t)
  exclusive(s.state,()=>{
    assert.throws(()=>runOnce(...s.inputs,s.approval),/EEXIST/)
    assert.throws(()=>changePolicy(s,{action:'revoke'}),/EEXIST/)
  })
})
test('edited history fails signature verification',t=>{
  const s=setup(t)
  changePolicy(s,{action:'revoke'})
  const path=join(s.state,'policy-1.json')
  const event=JSON.parse(readFileSync(path))
  event.change={action:'cancel',id:s.r.id}
  writeFileSync(path,JSON.stringify(event))
  assert.throws(()=>previewOnce(...s.inputs),/signature/)
})

test('independent current receipt detects removal of latest event',t=>{
  const s=setup(t)
  changePolicy(s,{action:'revoke'})
  rmSync(join(s.state,'policy-1.json'))
  assert.throws(()=>runOnce(...s.inputs,s.approval),/receipt/)
})
