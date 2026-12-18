// Read one public synthetic fixture from a commit already available locally.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { replay, scenario } from './queue-simulation.mjs'

export function inspectFixture(repo,commit) {
  if (typeof commit!=='string'|| !/^[a-f0-9]{40}$/.test(commit)) throw Error('Expected full commit SHA')
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)))
  const git=(...args)=>execFileSync('git',['--no-replace-objects','--no-lazy-fetch',...args],
    {cwd:repo,env,maxBuffer:16384,stdio:['ignore','pipe','pipe']})
  if (git('cat-file','-t',commit).toString().trim()!=='commit') throw Error('Expected a commit')
  const file='tests/workforce/transport-fixture.json'
  const entry=git('ls-tree','-z',commit,'--',file).toString()
  const match=/^100644 blob ([a-f0-9]{40})\t/.exec(entry)
  if (!match || entry!==match[0]+file+'\0') throw Error('Expected regular fixture file')
  const raw=git('cat-file','blob',match[1])
  const expected=JSON.stringify({version:1,kind:'synthetic-replay',asOf:10000,events:scenario()},null,2)+'\n'
  if (!raw.equals(Buffer.from(expected))) throw Error('Unexpected fixture bytes')
  const fixture=JSON.parse(raw.toString())
  const snapshot=replay(fixture.events,fixture.asOf)
  return {version:1,mode:'synthetic-only',commit,blob:match[1],counts:snapshot.counts,
    duplicates:snapshot.duplicates,remoteIntake:false,dispatchAllowed:false}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length!==4) throw Error()
    console.log(JSON.stringify(inspectFixture(process.argv[2],process.argv[3]),null,2))
  } catch {
    console.error('Fixture unavailable or rejected. Supply a local checkout root and trusted full commit SHA.')
    process.exitCode=1
  }
}
