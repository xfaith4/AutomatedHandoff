import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brief, evaluate } from './architect.mjs'
import { draft } from './draft.mjs'
import { trace } from './trace.mjs'

const digest = value => createHash('sha256').update(JSON.stringify(value,(_,v)=>
  v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest('hex')
const read = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
const text = value => typeof value === 'string' && value.trim().length > 0
function requireThat(ok,message) {
  if (!ok) throw Error(message)
}

export function prepare(input,request) {
  const review = input?.review ?? input
  requireThat(trace(review).status === 'owner-review','Blocked review or missing evidence')
  const b = review.blueprint
  const rebuilt = evaluate(request,{status:'proposed',fingerprint:review.fingerprint,
    contract:b.contract,integration:b.integration,components:b.components,rationale:review.rationale})
  requireThat(digest(review) === digest(rebuilt),'Review differs from current evidence or holds')
  const paths = new Set(b.components.flatMap(c=>c.files))
  return {snapshot:review,feature:b.feature,base:b.base,contract:b.contract,reviewDigest:digest(review),
    sharedFiles:request.evidence.candidates.filter(c=>c.shared && paths.has(c.file)).map(c=>c.file),
    owner:'',extractionDecision:'',decisions:b.holds.map(hold=>({hold,resolution:''}))}
}

function history(dir) {
  const files = readdirSync(dir).filter(name=>/^approval-\d+\.json$/.test(name))
  let previous=null
  for (let i=1;i<=files.length;i++) {
    const {record,hash} = read(join(dir,'approval-'+i+'.json'))
    requireThat(record.version===i && record.previous===(previous?.hash ?? null) &&
      hash===digest(record) && (!previous || previous.record.decision.feature===record.decision.feature),
      'Broken approval history')
    previous={record,hash}
  }
  return previous
}

export function recordDecision(dir,template,decision,previousHash) {
  requireThat(text(decision.owner) && text(decision.extractionDecision) &&
    Array.isArray(decision.decisions) && decision.decisions.every(d=>text(d.resolution)),
    'Owner, extraction decision and hold resolutions required')
  const blank = {...decision,owner:'',extractionDecision:'',
    decisions:decision.decisions.map(d=>({...d,resolution:''}))}
  requireThat(digest(blank)===digest(template),'Decision does not match exact review and holds')
  const last=history(dir)
  requireThat((last?.hash ?? 'first')===previousHash,'Expected current approval hash')
  requireThat(!last || last.record.decision.feature===template.feature,'Use one directory per feature')
  const record={version:(last?.record.version ?? 0)+1,previous:last?.hash ?? null,
    timestamp:new Date().toISOString(),decision}
  const receipt={record,hash:digest(record)}
  writeFileSync(join(dir,'approval-'+record.version+'.json'),JSON.stringify(receipt,null,2)+'\n',
    {flag:'wx',mode:0o600})
  return receipt
}

export function verify(dir,template,expectedHash) {
  const last=history(dir)
  requireThat(last && last.hash===expectedHash,'Missing or superseded approval')
  requireThat(last.record.decision.reviewDigest===template.reviewDigest,'Approval is stale')
  return {mode:'planning-only',feature:template.feature,version:last.record.version,
    hash:last.hash,base:template.base,contract:template.contract}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action,repo,id,criteria,file,...args]=process.argv.slice(2)
    const count=new Map([['prepare',0],['approve',3],['verify',2]])
    requireThat(file && args.length===count.get(action),'See approval.md for command arguments')
    const template=prepare(read(file),brief(draft(repo,id),read(criteria)))
    let result=template
    if (action!=='prepare') {
      const [dir,anchor,decision]=args
      const rel=relative(realpathSync(repo),realpathSync(dir))
      requireThat(isAbsolute(rel) || /^\.\.([\\/]|$)/.test(rel),'Use external history directory')
      result=action==='approve' ? recordDecision(dir,template,read(decision),anchor) : verify(dir,template,anchor)
    }
    console.log(JSON.stringify(result,null,2))
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message)
    process.exitCode=1
  }
}
