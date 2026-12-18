import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { prepare, verify } from './approval.mjs'
import { brief } from './architect.mjs'
import { draft } from './draft.mjs'
import { plan } from './plan.mjs'

const read = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))

export function approvedPlan(repo,id,criteriaFile,reviewFile,history,hash,limit=3) {
  const rel = relative(realpathSync(repo),realpathSync(history))
  if (!isAbsolute(rel) && !/^\.\.([\\/]|$)/.test(rel)) throw Error('Use external history directory')
  const request = brief(draft(repo,id),read(criteriaFile))
  const template = prepare(read(reviewFile),request)
  const approval = verify(history,template,hash)
  const { blueprint,criteria } = template.snapshot
  // The receipt covers every hold. Never mutate the held review or grant execution.
  const {review} = plan({...blueprint,holds:[]},limit)
  const components = new Map(blueprint.components.map(c=>[c.id,c]))
  if (review.assignments.length !== components.size) throw Error('Ownership regrouping requires review')
  const assignments = review.assignments.map(job=>{
    const c = components.get(job.id)
    return {...job,approval,feature:id,wave:1+review.waves.findIndex(ids=>ids.includes(job.id)),
      interface:c.interface,provides:c.provides,consumes:c.consumes,consumer:c.consumer,
      failureCase:c.failureCase,acceptance:job.criteria.map(key=>({
        id:key,expected:criteria[key],fixture:c.fixtures[key],verify:c.proof[key]
      }))}
  })
  return {mode:'planning-only',approval,feature:id,reviewDigest:template.reviewDigest,
    sharedFiles:template.sharedFiles,workerLimit:limit,strategy:review.strategy,
    waves:review.waves,assignments}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [repo,id,criteria,review,dir,hash,limit='3',...extra] = process.argv.slice(2)
    if (!hash || extra.length) throw Error('Usage: node approved-plan.mjs <repo> <ID> <criteria> <review> <history> <trusted hash> [limit]')
    console.log(JSON.stringify(approvedPlan(repo,id,criteria,review,dir,hash,Number(limit)),null,2))
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message)
    process.exitCode=1
  }
}
