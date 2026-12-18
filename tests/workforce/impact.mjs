import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { discover } from './discover.mjs'

export function milestones(markdown) {
  const items = new Map()
  let release, status, fence, current
  const visible = markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, s=>s.replace(/[^\n]/g,' '))
  for (const [i,line] of visible.split(/\r?\n/).entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker?.startsWith(fence)) fence = null
      continue
    }
    if (marker) { fence = marker; continue }
    if (/^## /.test(line)) {
      release = line.match(/^## Release (\S+)/)?.[1]
      status = current = undefined
    }
    if (/^> Status: /.test(line)) status = line.slice(10).trim()
    const match = line.match(/^- \[([ xX])\] \[\[([\w.-]+)\]\]\s+(.*)$/)
    if (!match) {
      if (current && /^\s+\S/.test(line)) current.lines.push([i+1,line])
      else if (line.trim()) current = undefined
      continue
    }
    const [,mark,id,title] = match
    if (items.has(id)) throw Error('Duplicate milestone '+id)
    const dependencies = [...title.matchAll(/\(depends:\s*([^)]+)\)/g)]
      .flatMap(m=>m[1].split(',').map(x=>x.trim()))
    current = {id,done:mark!==' ',release,status,dependencies,lines:[[i+1,title]]}
    items.set(id,current)
  }
  if (!items.size) throw Error('No tagged milestones found')
  const seen = new Set(), visiting = new Set()
  function visit(id) {
    if (seen.has(id)) return
    if (visiting.has(id)) throw Error('Cycle at '+id)
    if (!items.has(id)) throw Error('Unknown dependency '+id)
    visiting.add(id)
    for (const dep of items.get(id).dependencies) visit(dep)
    visiting.delete(id)
    seen.add(id)
  }
  for (const id of items.keys()) visit(id)
  return items
}

export function assess(markdown, inventory, id) {
  const items = milestones(markdown)
  const item = items.get(id)
  if (!item) throw Error('Unknown milestone '+id)
  const holds = [], references = [], candidates = new Map()
  if (item.done) holds.push('Already complete')
  if (!item.release || item.status !== 'active') holds.push('Outside active release')
  for (const dep of item.dependencies) if (!items.get(dep).done) holds.push('Waiting for '+dep)
  for (const [line,text] of item.lines) {
    if (/\[owner(?:-hold)?\]|\(owner run\)|\[blocked\]/i.test(text)) holds.push('Owner or blocker at line '+line)
    for (const match of text.matchAll(/[\w./\\-]+\.(?:[cm]?[jt]sx?|psm?1|json)\b/gi)) {
      const token = match[0].replaceAll('\\','/').replace(/^\.\//,'')
      const hits = inventory.components.filter(c=>token.includes('/') ? c.file===token : posix.basename(c.file)===token)
      const kind = /\bcheck:/i.test(text.slice(0,match.index)) || /(^|\/)tests?\//i.test(token) ||
        /\.tests?\./i.test(token) ? 'verification' : 'candidate'
      references.push({line,token,kind,matches:hits.map(c=>c.file)})
      if (hits.length!==1) { holds.push((hits.length?'Ambiguous ':'Unresolved ')+token); continue }
      if (kind === 'verification') continue
      const node = hits[0]
      candidates.set(node.file,node)
    }
  }
  if (!candidates.size) holds.push('No explicit implementation match')
  const files = [...candidates.values()]
  const findings = inventory.findings.filter(f=>candidates.has(f.file))
  if (findings.length) holds.push('Review unresolved imports')
  if (files.some(f=>f.shared)) holds.push('Shared component needs ownership review')
  return {mode:'review-only',base:inventory.base,id,release:item.release,line:item.lines[0][0],
    dependencies:item.dependencies,holds,references,files,findings}
}

export function inspect(cwd,id,revision) {
  const inventory = discover(cwd,revision)
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
  const markdown = execFileSync('git',['--no-replace-objects','--no-lazy-fetch','cat-file','blob',
    inventory.base+':ROADMAP.md'],{cwd,env,encoding:'utf8',maxBuffer:8*1024*1024})
  return assess(markdown,inventory,id)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cwd,id,revision,...extra] = process.argv.slice(2)
    if (!cwd || !id || extra.length) throw Error('Usage: node impact.mjs <repo> <ID> [SHA]')
    console.log(JSON.stringify(inspect(cwd,id,revision),null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
