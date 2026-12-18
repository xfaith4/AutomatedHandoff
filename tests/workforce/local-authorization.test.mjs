import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { resolve } from 'node:path'
import { request } from './local-worker.mjs'
import { reconcile, issuerBytes, ownerBytes, rehearseAuthorization, statusOnly } from './local-authorization.mjs'

const pem = key=>key.export({type:'spki',format:'pem'})
const signature = (key,bytes)=>sign(null,bytes,key).toString('hex')
function sample() {
  const issuer=generateKeyPairSync('ed25519')
  const owner=generateKeyPairSync('ed25519')
  const policy={version:1,worker:'fixture',scope:'staging',root:resolve('synthetic'),
    issuerKey:pem(issuer.publicKey),ownerKey:pem(owner.publicKey),enabled:true,cancelled:[]}
  const r=request('fixture','staging',1000)
  const env={request:r,signature:signature(issuer.privateKey,issuerBytes(r))}
  const bytes=ownerBytes(policy,env,'fixture',1000)
  const approval=signature(owner.privateKey,bytes)
  const run=()=>rehearseAuthorization(policy,env,approval,'fixture',1001)
  return {policy,env,approval,bytes,issuer,run}
}
test('independent keys verify without dispatch or disclosure',()=>{
  const {run,env}=sample()
  const auth=run()
  assert.equal(auth.dispatchAllowed,false)
  assert.equal(auth.remoteIntake,false)
  const id=env.request.id
  const result={id,status:'completed',names:['private'],count:1,root:'secret',worker:'fixture'}
  assert.deepEqual(statusOnly(result,auth),{version:1,id,status:'completed'})
  assert.throws(()=>statusOnly({...result,id:'wrong'},auth))
  assert.throws(()=>statusOnly({...result,status:'secret'},auth))
})
test('issuer cannot approve',()=>{
  const {policy,env,bytes,issuer}=sample()
  assert.throws(()=>rehearseAuthorization(policy,env,signature(issuer.privateKey,bytes),'fixture',1001),/Signature/)
})
for (const [name,change] of [
  ['self approval',({policy:p})=>p.ownerKey=p.issuerKey],
  ['folder changed',({policy:p})=>p.root=resolve('other')],
  ['policy disabled',({policy:p})=>p.enabled=false],
  ['cancelled',({policy:p,env:e})=>p.cancelled.push(e.request.id)],
  ['changed expiration',({env:e})=>e.request.expiresAt--],
  ['changed scope',({env:e})=>e.request.scope='other'],
  ['wrong worker',({policy:p})=>p.worker='other'],
  ['embedded command',({env:e})=>e.request.command='untrusted'],
  ['extra path',({env:e})=>e.root='other'],
  ['rotated key',({policy:p})=>p.issuerKey=pem(generateKeyPairSync('ed25519').publicKey)],
  ['bad signature',({env:e})=>e.signature='00'.repeat(64)]
]) test(name,()=>{
  const s=sample()
  change(s)
  assert.throws(s.run)
})
test('expiry checked again after approval',()=>{
  const {policy,env,approval}=sample()
  assert.throws(()=>rehearseAuthorization(policy,env,approval,'fixture',env.request.expiresAt),/window/)
})

test('interrupted, conflicting and mismatched records require review without retry',()=>{
  const auth=sample().run()
  const claim={id:auth.id,started:1002,digest:'a'.repeat(64),worker:'fixture',
    operation:'list-immediate-directories',scope:'staging'}
  const result={...claim,status:'completed',finished:1003}
  const failed={id:auth.id,status:'failed',finished:1003}
  assert.equal(reconcile(auth,claim,result).status,'completed')
  assert.equal(reconcile(auth,claim,null,failed).status,'failed')
  for (const records of [[claim],[claim,result,failed],[claim,{...result,digest:'wrong'}],
    [null,result],[claim,{...result,finished:999}]]) {
    assert.deepEqual(reconcile(auth,...records),{status:'owner-review',retryAllowed:false})
  }
})
