// Explicit local one-request approval. No listener, private keys or remote transport.
import { createHash, verify } from 'node:crypto'
import { hostname } from 'node:os'
import { exclusive, verifiedRecord } from './enrollment.mjs'
import { verifiedIssuerContext, statusOnly } from './local-authorization.mjs'
import { inspect, execute } from './local-worker.mjs'

function prepare(state,receipt,envelope) {
  const {record}=verifiedRecord(state,receipt)
  const {policy,workerId}=record
  const raw=JSON.stringify(envelope.request)
  const preview=inspect(raw,hostname(),policy.scope,policy.root)
  const issuerCheck=verifiedIssuerContext(policy,envelope,hostname())
  const bytes=Buffer.from(JSON.stringify(['AutomatedHandoff/local-once/v1',workerId,
    receipt,preview.digest,issuerCheck.toString('base64')]))
  return {policy,raw,preview,bytes,workerId}
}

export function previewOnce(state,receipt,envelope) {
  const {preview,bytes,workerId}=prepare(state,receipt,envelope)
  return {...preview,workerId,receipt,bytes}
}

export function runOnce(state,receipt,envelope,signature) {
  return exclusive(state,()=>runLocked(state,receipt,envelope,signature))
}

function runLocked(state,receipt,envelope,signature) {
  const {policy,raw,preview,bytes}=prepare(state,receipt,envelope)
  if (typeof signature!=='string' || !/^[a-f0-9]{128}$/.test(signature) ||
      !verify(null,bytes,policy.ownerKey,Buffer.from(signature,'hex')))
    throw Error('One-request approval required')
  const authorizationDigest=createHash('sha256').update(bytes).digest('hex')
  const result=execute(raw,hostname(),policy.scope,policy.root,state,preview.digest,authorizationDigest)
  return statusOnly(result,{id:preview.request.id,status:'signatures-verified'})
}
