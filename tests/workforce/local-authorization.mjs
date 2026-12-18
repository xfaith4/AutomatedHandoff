// Offline policy rehearsal only. No operation, network transport or signing key storage.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { validate } from './local-worker.mjs'

function requireThat(ok,message) {
  if (!ok) throw Error(message)
}
function exact(value,keys) {
  requireThat(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k)),
    'Unexpected envelope fields')
}
const digest = bytes=>createHash('sha256').update(bytes).digest('hex')
function publicKey(pem) {
  requireThat(typeof pem==='string' && pem.startsWith('-----BEGIN PUBLIC KEY-----') &&
    pem.length<=1024,'Expected public key')
  const key=createPublicKey(pem)
  requireThat(key.asymmetricKeyType==='ed25519','Expected Ed25519')
  return key
}
function valid(key,bytes,signature) {
  requireThat(typeof signature==='string' && /^[a-f0-9]{128}$/.test(signature) &&
    verify(null,bytes,key,Buffer.from(signature,'hex')),'Signature rejected')
}

// A fixed tuple avoids depending on the incoming JSON object's property order.
export function issuerBytes(r) {
  return Buffer.from(JSON.stringify(['AutomatedHandoff/issuer/v1',r.version,r.id,r.worker,
    r.operation,r.scope,r.issuedAt,r.expiresAt]))
}

export function ownerBytes(policy,envelope,host,now=Date.now()) {
  requireThat(policy.enabled===true,'Disabled or wrong host')
  return verifiedIssuerContext(policy,envelope,host,now)
}

// Pure issuer verification. This does not authorize an operation.
export function verifiedIssuerContext(policy,envelope,host,now=Date.now()) {
  exact(policy,['version','worker','scope','root','issuerKey','ownerKey','enabled','cancelled'])
  exact(envelope,['request','signature'])
  requireThat(policy.version===1 && typeof policy.worker==='string' &&
    policy.worker.toLowerCase()===host.toLowerCase(),'Disabled or wrong host')
  const r=envelope.request
  validate(r,host,policy.scope,now)
  requireThat(typeof policy.root==='string' && isAbsolute(policy.root) &&
    resolve(policy.root)===policy.root && !/^[\\/]{2}/.test(policy.root) &&
    resolve(policy.root,'..')!==policy.root,'Invalid root mapping')
  requireThat(Array.isArray(policy.cancelled) && policy.cancelled.every(id=>typeof id==='string') &&
    !policy.cancelled.some(id=>id.toLowerCase()===r.id),'Cancelled or invalid cancellation list')
  const issuer=publicKey(policy.issuerKey)
  const owner=publicKey(policy.ownerKey)
  requireThat(!issuer.equals(owner),'Separate issuer and owner keys required')
  const bytes=issuerBytes(r)
  valid(issuer,bytes,envelope.signature)
  return Buffer.from(JSON.stringify(['AutomatedHandoff/owner/v1',digest(bytes),envelope.signature,
    policy.worker,policy.scope,policy.root,policy.issuerKey,policy.ownerKey,'status-only']))
}

export function rehearseAuthorization(policy,envelope,approval,host,now=Date.now()) {
  const bytes=ownerBytes(policy,envelope,host,now)
  valid(publicKey(policy.ownerKey),bytes,approval)
  return {version:1,id:envelope.request.id,status:'signatures-verified',
    authorizationDigest:digest(bytes),remoteIntake:false,dispatchAllowed:false}
}

// Only this narrow projection is eligible for a future sharing review.
export function statusOnly(result,authorization) {
  requireThat(authorization?.status==='signatures-verified' &&
    typeof authorization.id==='string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(authorization.id) &&
    result?.id===authorization.id && ['completed','failed'].includes(result.status),'Unmatched result')
  return {version:1,id:result.id,status:result.status}
}

export function reconcile(authorization,claim,result,failure) {
  const id=authorization?.id
  const hold={status:'owner-review',retryAllowed:false}
  if (!claim || claim.id!==id || !Number.isSafeInteger(claim.started) ||
      !/^[a-f0-9]{64}$/.test(claim.digest) || Boolean(result)===Boolean(failure)) return hold
  const end=result || failure
  if (claim.authorizationDigest!==undefined || end.authorizationDigest!==undefined) {
    if (!/^[a-f0-9]{64}$/.test(claim.authorizationDigest) ||
        claim.authorizationDigest!==end.authorizationDigest ||
        claim.authorizationDigest!==authorization.authorizationDigest) return hold
  }
  if (!Number.isSafeInteger(end.finished) || end.finished<claim.started ||
      end.status!==(result?'completed':'failed')) return hold
  if (result && ['digest','scope','worker','operation'].some(key=>result[key]!==claim[key])) return hold
  try { return {...statusOnly(end,authorization),retryAllowed:false} }
  catch { return hold }
}
