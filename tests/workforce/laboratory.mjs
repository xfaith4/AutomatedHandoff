import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { readiness } from './readiness.mjs'
import { approvedPlan } from './approved-plan.mjs'

function outside(parent,child) {
  const rel = relative(parent,child)
  return isAbsolute(rel) || /^\.\.([\\/]|$)/.test(rel)
}

function git(repo,...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
  return execFileSync('git',['--no-replace-objects','--no-lazy-fetch','--literal-pathspecs',...args],
    {cwd:repo,env,maxBuffer:4*1024*1024})
}

function materialize(repo,base,file,workspace) {
  if (!/\.(?:[cm]?[jt]sx?|ps1|psm1)$/i.test(file) ||
      /(^|\/)(?:\.|node_modules\/)|secret|credential|private[-_]?key/i.test(file))
    throw Error('Only non-hidden source and test files supported')
  const entry=git(repo,'ls-tree','-z',base,'--',file).toString()
  const match=/^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(entry)
  if (!match || match[2]!==file) throw Error('Expected a pinned regular file')
  const data=git(repo,'cat-file','blob',match[1])
  if (data.includes(0) || data.length>256*1024) throw Error('Unsupported blob')
  const dest=join(workspace,file)
  if (outside(workspace,dest)) throw Error('Invalid destination')
  mkdirSync(dirname(dest),{recursive:true})
  writeFileSync(dest,data,{flag:'wx',mode:0o600})
  if (!readFileSync(dest).equals(data)) throw Error('Snapshot mismatch')
}

// Internal test observer only. The CLI never loads a plugin or runs project code.
export async function rehearse(inputs,policy,observe=()=>{},temp=tmpdir()) {
  const repo=realpathSync(inputs[0])
  const parent=realpathSync(temp)
  const top=realpathSync(git(repo,'rev-parse','--show-toplevel').toString().trimEnd())
  if (repo!==top || !outside(top,parent)) throw Error('Require checkout root and external temp directory')
  const report=readiness(...inputs,policy)
  if (report.status!=='plan-ready') throw Error('Readiness blocked')
  const plan=approvedPlan(...inputs,policy.workers)
  const root=mkdtempSync(join(parent,'handoff-lab-'))
  const jobs=[]
  try {
    for (const [index,job] of plan.assignments.entries()) {
      const dir=join(root,String(index))
      const workspace=join(dir,'source')
      const state=join(dir,'state')
      mkdirSync(workspace,{recursive:true})
      mkdirSync(state)
      for (const file of job.writes) materialize(repo,report.base,file,workspace)
      const metadata={planId:report.planId,base:report.base,id:job.id,dispatchAllowed:false}
      writeFileSync(join(state,'job.json'),JSON.stringify(metadata),{flag:'wx'})
      writeFileSync(join(state,'fixture.json'),JSON.stringify({synthetic:true,records:[
        {id:'example-1',value:1},{id:'example-2',value:null}
      ]}),{flag:'wx'})
      jobs.push({id:job.id,workspace,state,fileCount:job.writes.length})
    }
    await observe(jobs)
  } finally {
    rmSync(root,{recursive:true,force:true,maxRetries:3})
  }
  return {mode:'rehearsal',planId:report.planId,base:report.base,dispatchAllowed:false,
    cleaned:!existsSync(root),jobs:jobs.map(({id,fileCount})=>({id,fileCount}))}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const args=process.argv.slice(2)
    if (args.length!==7) throw Error('Usage: node laboratory.mjs <repo> <ID> <criteria> <review> <history> <trusted hash> <policy.json>')
    const policy=JSON.parse(readFileSync(args.pop(),'utf8').replace(/^\uFEFF/,''))
    console.log(JSON.stringify(await rehearse(args,policy),null,2))
  } catch(error) {
    console.error(error instanceof SyntaxError?'Invalid JSON':error.message)
    process.exitCode=1
  }
}
