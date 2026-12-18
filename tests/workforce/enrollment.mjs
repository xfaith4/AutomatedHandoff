import { createHash, createPublicKey, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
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

export function verifiedRecord(state,receipt) {
  const file=join(directory(state),'enrollment.json')
  const record=JSON.parse(bounded(file,8192))
  check(digest(record)===receipt,'Enrollment receipt mismatch')
  const p=record.policy
  const rebuilt=candidate(state,p.root,p.scope,p.issuerKey,p.ownerKey)
  check(digest(rebuilt.policy)===digest(p) && rebuilt.summary.previewDigest===record.previewDigest,
    'Enrollment no longer matches host or policy')
  return {record,summary:{...rebuilt.summary,workerId:record.workerId,receipt}}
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
