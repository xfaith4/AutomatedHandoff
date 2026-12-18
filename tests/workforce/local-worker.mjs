import { createHash, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { lstatSync, readSync, opendirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const operation='list-immediate-directories'
const fields=['version','id','worker','operation','scope','issuedAt','expiresAt']
const label=s=>typeof s==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s)
const ttl=15*60*1000
const hash=s=>createHash('sha256').update(s).digest('hex')
function check(ok,message) {
  if (!ok) throw Error(message)
}

export function request(worker,scope,now=Date.now()) {
  check(label(worker) && label(scope),'Invalid identity')
  return {version:1,id:randomUUID(),worker,operation,scope,issuedAt:now,expiresAt:now+ttl}
}

export function validate(r,worker,scope,now=Date.now()) {
  check(r && Object.keys(r).length===fields.length && fields.every(k=>Object.hasOwn(r,k)) &&
    r.version===1 && r.operation===operation,'Unsupported request')
  check(typeof r.id==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(r.id),'Invalid ID')
  check(label(r.worker) && r.worker.toLowerCase()===worker.toLowerCase() &&
    label(r.scope) && r.scope===scope,'Worker or scope mismatch')
  check(Number.isSafeInteger(r.issuedAt) && Number.isSafeInteger(r.expiresAt) &&
    r.issuedAt<=now && now<r.expiresAt && r.expiresAt-r.issuedAt<=ttl,'Invalid request window')
}

function localDirectory(path) {
  check(isAbsolute(path) && !path.startsWith('\\\\') && !path.startsWith('//'),'Use a local absolute directory')
  const full=resolve(path)
  let current=parse(full).root
  check(current!==full,'Drive roots forbidden')
  for (const segment of full.slice(current.length).split(/[\\/]/)) {
    current=join(current,segment)
    const stat=lstatSync(current)
    check(stat.isDirectory() && !stat.isSymbolicLink(),'Linked or invalid directory')
  }
  return full
}

export function inspect(raw,worker,scope,path) {
  check(raw.length<=4096,'Oversized request')
  const r=JSON.parse(raw.replace(/^\uFEFF/,''))
  validate(r,worker,scope)
  const root=localDirectory(path)
  const digest=hash(JSON.stringify([raw,root]))
  return {request:r,root,digest}
}

export function execute(raw,worker,scope,path,state,approval,authorizationDigest) {
  const {request:r,root,digest}=inspect(raw,worker,scope,path)
  check(approval===digest,'Preview digest mismatch')
  const audit=localDirectory(state)
  const rel=relative(root,audit)
  check(isAbsolute(rel) || /^\.\.([\\/]|$)/.test(rel),'Audit directory must be outside target')
  if (authorizationDigest!==undefined) check(/^[a-f0-9]{64}$/.test(authorizationDigest),'Invalid authorization digest')
  const save=(suffix,data)=>writeFileSync(join(audit,r.id+suffix),JSON.stringify({...data,authorizationDigest})+'\n',{flag:'wx',mode:0o600})
  save('.claim.json',{id:r.id,digest,worker,scope,operation,started:Date.now()})
  const names=[]
  try {
    const dir=opendirSync(root)
    try {
      let entry, scanned=0
      while ((entry=dir.readSync())!==null) {
        check(++scanned<=10000,'Scan limit exceeded')
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue
        check(names.length<500,'Directory limit exceeded')
        names.push(entry.name)
      }
    } finally { dir.closeSync() }
    validate(r,worker,scope)
  } catch(error) {
    save('.failed.json',{id:r.id,status:'failed',finished:Date.now()})
    throw error
  }
  names.sort()
  const result={version:1,id:r.id,worker,operation,scope,digest,status:'completed',
    count:names.length,evidenceHash:hash(JSON.stringify(names)),finished:Date.now()}
  save('.result.json',result)
  return {...result,names}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const [action,scope,path,state,approval,...extra]=process.argv.slice(2)
    const worker=hostname()
    if (action==='request' && scope && !path) console.log(JSON.stringify(request(worker,scope)))
    else {
      check(path && !extra.length && ((action==='preview' && !state) ||
        (action==='run' && state && approval)),'See local-worker.md for arguments')
      const buffer=Buffer.alloc(4097)
      let used=0
      while (used<buffer.length) {
        const n=readSync(0,buffer,used,buffer.length-used,null)
        if (!n) break
        used+=n
      }
      check(used<=4096,'Oversized request')
      const raw=buffer.toString('utf8',0,used).trim()
      const result=action==='preview'?inspect(raw,worker,scope,path):execute(raw,worker,scope,path,state,approval)
      console.log(JSON.stringify(result))
    }
  } catch(error) {
    console.error(error.code || (error instanceof SyntaxError?'Invalid JSON':error.message))
    process.exitCode=1
  }
}
