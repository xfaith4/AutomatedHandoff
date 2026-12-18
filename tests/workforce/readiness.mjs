import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { approvedPlan } from './approved-plan.mjs'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const positive = n => Number.isSafeInteger(n) && n > 0
const label = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s)
function exact(value,keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(k=>Object.hasOwn(value,k)))
    throw Error('Policy fields or assignment IDs do not match')
}

export function readiness(repo,id,criteria,review,history,receipt,policy) {
  exact(policy,['project','workers','maxUsdCents','maxSessions','allocations'])
  if (!label(policy.project) || ![policy.workers,policy.maxUsdCents,policy.maxSessions].every(positive))
    throw Error('Invalid project or limits')
  const plan = approvedPlan(repo,id,criteria,review,history,receipt,policy.workers)
  exact(policy.allocations,plan.assignments.map(a=>a.id))
  const issues = []
  let allocatedUsdCents=0, allocatedSessions=0
  const jobs = plan.assignments.map(job=>{
    const allocation=policy.allocations[job.id]
    exact(allocation,['usdCents','sessions'])
    const {usdCents,sessions}=allocation
    if (!positive(usdCents) || !positive(sessions)) throw Error('Invalid allocation for '+job.id)
    allocatedUsdCents+=usdCents
    allocatedSessions+=sessions
    if (![allocatedUsdCents,allocatedSessions].every(Number.isSafeInteger)) throw Error('Allocation overflow')
    for (const a of job.acceptance) {
      const check=a.verify.trim().toLowerCase()
      if ([job.objective,a.expected].some(s=>s.trim().toLowerCase()===check))
        issues.push(['check',job.id,a.id,'Specify an independent verification step.'])
    }
    return {id:job.id,role:job.role,dependsOn:job.dependsOn,usdCents,sessions,
      checkCount:job.acceptance.length}
  })
  if (allocatedUsdCents>policy.maxUsdCents)
    issues.push(['budget',null,null,'Reduce allocations or revise the cost ceiling.'])
  if (allocatedSessions>policy.maxSessions)
    issues.push(['sessions',null,null,'Reduce allocations or revise the session ceiling.'])

  const budget={currency:'USD',maxUsdCents:policy.maxUsdCents,allocatedUsdCents,
    maxSessions:policy.maxSessions,allocatedSessions,spentUsdCents:null,usedSessions:null}
  const {project,workers}=policy
  const {base,contract,version}=plan.approval
  const scope={schemaVersion:1,project,feature:id,base,contract,version,receipt,workers,budget}
  const planId=hash([scope,jobs,issues])
  const decisions=issues.map(([code,jobId,criterion,question])=>({
    id:hash([planId,code,jobId,criterion]),code,jobId,criterion,question,status:'open'
  }))
  const blocked=decisions.length>0
  return {...scope,planId,mode:'planning-only',dispatchAllowed:false,
    status:blocked?'blocked':'plan-ready',decisions,
    assignments:jobs.map(job=>({...job,status:blocked?'held':job.dependsOn.length?'waiting':'planned'})),
    waves:blocked?[]:plan.waves}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const args=process.argv.slice(2)
    if (args.length!==7) throw Error('Usage: node readiness.mjs <repo> <ID> <criteria> <review> <history> <trusted hash> <policy.json>')
    const policy=JSON.parse(readFileSync(args.pop(),'utf8').replace(/^\uFEFF/,''))
    const report=readiness(...args,policy)
    console.log(JSON.stringify(report,null,2))
    if (report.status==='blocked') process.exitCode=2
  } catch(error) {
    console.error(error instanceof SyntaxError?'Invalid JSON':error.message)
    process.exitCode=1
  }
}
