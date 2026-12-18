import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const hash = bytes=>createHash('sha256').update(bytes).digest('hex')
const digest = value=>hash(JSON.stringify(value))
function check(ok,message) {
  if (!ok) throw Error(message)
}

function directory(path) {
  check(isAbsolute(path) && !/^[\\/]{2}/.test(path) && resolve(path)===path &&
    dirname(path)!==path,'Use a normalized local directory below the volume root')
  for (let current=path; dirname(current)!==current; current=dirname(current)) {
    const stat=lstatSync(current)
    check(stat.isDirectory() && !stat.isSymbolicLink(),'Linked or invalid directory')
  }
  return path
}
function bounded(path,size) {
  directory(dirname(path))
  const stat=lstatSync(path)
  check(stat.isFile() && stat.size<=size,'Expected a small regular file')
  return readFileSync(path,'utf8')
}
function key(pem) {
  check(typeof pem==='string' && /^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=]+\r?\n-----END PUBLIC KEY-----(?:\r?\n)?$/.test(pem),
    'Expected exactly one Ed25519 SPKI public key')
  const k=createPublicKey(pem)
  const canonical=k.export({type:'spki',format:'pem'})
  check(k.asymmetricKeyType==='ed25519' && canonical.trim()===pem.replaceAll('\r','').trim(),
    'Noncanonical or unsupported public key')
  return {pem:canonical,pin:hash(k.export({type:'spki',format:'der'}))}
}

function candidate(state,root,scope,issuerPem,ownerPem) {
  directory(state)
  directory(root)
  const rel=relative(root,state)
  check(isAbsolute(rel) || /^\.\.([\\/]|$)/.test(rel),'State must be outside target')
  const worker=hostname()
  for (const name of [scope,worker]) check(typeof name==='string' && /^[\w-]{1,64}$/.test(name),'Invalid worker or scope')
  const issuer=key(issuerPem),owner=key(ownerPem)
  check(issuer.pin!==owner.pin,'Separate keys required')
  const policy={version:1,worker,scope,root,issuerKey:issuer.pem,ownerKey:owner.pem,enabled:false,cancelled:[]}
  const summary={state,root,scope,worker,issuer:issuer.pin,owner:owner.pin,
    previewDigest:digest(['local-enrollment-v1',state,policy]),remoteIntake:false,dispatchAllowed:false}
  return {policy,summary}
}

// Serialize policy commits with signed local runs. A stale lock blocks both.
export function exclusive(state,fn) {
  const lock=join(directory(state),'local-operation.lock')
  writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})
  try { return fn() } finally { unlinkSync(lock) }
}

function transition(ctx,change) {
  const {record,summary,revision,used}=ctx
  check(!summary.revoked,'Enrollment revoked')
  const action=change?.action
  const p=record.policy
  let normalized
  if (action==='cancel') {
    check(typeof change.id==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(change.id),'Invalid request ID')
    check(!p.cancelled.includes(change.id),'Already cancelled')
    normalized={action,id:change.id}
  } else if (action==='rotate') {
    const {role}=change
    check(['issuer','owner'].includes(role),'Unknown key role')
    const next=key(change.publicKey)
    check(!used.has(next.pin),'Reused key')
    normalized={action,role,publicKey:next.pem}
  } else {
    check(action==='revoke','Unknown action')
    normalized={action}
  }
  check(Object.keys(change).length===Object.keys(normalized).length,'Unexpected change fields')
  const bytes=Buffer.from(JSON.stringify(['local-policy/v1',record.workerId,summary.receipt,revision+1,normalized]))
  return {bytes,normalized}
}

function applyChange(ctx,event) {
  const {bytes,normalized:c}=transition(ctx,event.change)
  const p=ctx.record.policy
  check(typeof event.signature==='string' && /^[a-f0-9]{128}$/.test(event.signature) &&
    verify(null,bytes,p.ownerKey,Buffer.from(event.signature,'hex')),'Invalid policy signature')
  if (c.action==='cancel') p.cancelled.push(c.id)
  if (c.action==='rotate') {
    const next=key(c.publicKey)
    p[c.role+'Key']=next.pem
    ctx.summary[c.role]=next.pin
    ctx.used.add(next.pin)
  }
  if (c.action==='revoke') ctx.summary.revoked=true
  ctx.summary.receipt=digest([bytes.toString('base64'),event.signature])
  ctx.summary.revision=++ctx.revision
}

function loadHistory(state,receipt) {
  const file=join(directory(state),'enrollment.json')
  const record=JSON.parse(bounded(file,8192))
  const initial=digest(record)
  const count=readdirSync(state).filter(f=>/^policy-\d+\.json$/i.test(f)).length
  if (!count) check(initial===receipt,'Enrollment receipt mismatch')
  const p=record.policy
  const rebuilt=candidate(state,p.root,p.scope,p.issuerKey,p.ownerKey)
  check(digest(rebuilt.policy)===digest(p) && rebuilt.summary.previewDigest===record.previewDigest,
    'Enrollment no longer matches host or policy')
  const summary={...rebuilt.summary,workerId:record.workerId,receipt:initial}
  const ctx={record,summary,revision:0,used:new Set([summary.issuer,summary.owner])}
  for (let i=1;i<=count;i++) {
    const event=JSON.parse(bounded(join(state,'policy-'+i+'.json'),4096))
    check(Object.keys(event).length===2,'Malformed policy event')
    applyChange(ctx,event)
  }
  check(summary.receipt===receipt,'Enrollment receipt mismatch')
  return ctx
}

export function verifiedRecord(state,receipt) {
  const {record,summary}=loadHistory(state,receipt)
  check(!summary.revoked,'Enrollment revoked')
  return {record,summary}
}

export function policyBytes(state,receipt,change) {
  return transition(loadHistory(state,receipt),change).bytes
}

export function updatePolicy(state,receipt,change,signature) {
  return exclusive(state,()=>{
    const ctx=loadHistory(state,receipt)
    const event={change:transition(ctx,change).normalized,signature}
    applyChange(ctx,event)
    writeFileSync(join(state,'policy-'+ctx.revision+'.json'),JSON.stringify(event),
      {flag:'wx',mode:0o600,flush:true})
    return ctx.summary
  })
}

export function enrollment(action,...args) {
  const [state,root,scope,issuer,owner,approval]=args
  const counts=new Map([['preview',5],['save',6],['verify',2]])
  check(counts.get(action)===args.length && counts.has(action),'See local-worker.md for enrollment arguments')
  const file=join(directory(state),'enrollment.json')
  if (action==='verify') return verifiedRecord(state,args[1]).summary
  const {policy,summary}=candidate(state,root,scope,bounded(issuer,1024),bounded(owner,1024))
  if (action==='preview') return summary
  check(approval===summary.previewDigest,'Preview changed')
  const record={workerId:randomUUID(),previewDigest:approval,policy}
  writeFileSync(file,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600})
  return {...summary,workerId:record.workerId,receipt:digest(record)}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(enrollment(...process.argv.slice(2)),null,2)) }
  catch(error) {
    console.error(error.code || (error instanceof SyntaxError?'Invalid record':error.message))
    process.exitCode=1
  }
}
