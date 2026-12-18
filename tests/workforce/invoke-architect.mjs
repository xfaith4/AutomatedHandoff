import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brief, evaluate } from './architect.mjs'
import { draft } from './draft.mjs'

function parse(raw, label) {
  try { return JSON.parse(raw) }
  catch { throw Error('Invalid JSON in '+label) }
}

export function invoke(build, {budget, seconds, executable='claude'}, run=spawnSync) {
  if (!Number.isFinite(budget) || budget < 0.01 || budget > 100)
    throw Error('Budget must be between 0.01 and 100 USD')
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 1800)
    throw Error('Timeout must be 1–1800 seconds')
  const request = build()
  const input = JSON.stringify(request)
  if (Buffer.byteLength(input)>256*1024) throw Error('Brief exceeds 256 KiB')
  const args = ['-p','--output-format','json','--tools','','--disable-slash-commands',
    '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--no-session-persistence',
    '--max-turns','1','--max-budget-usd',String(budget)]
  const cwd = mkdtempSync(join(tmpdir(),'architect-'))
  let child
  try {
    child = run(executable,args,{cwd,input,encoding:'utf8',shell:false,
      timeout:seconds*1000,killSignal:'SIGKILL',maxBuffer:1024*1024,windowsHide:true})
  } finally {
    rmSync(cwd,{recursive:true,force:true,maxRetries:3})
  }
  if (child.error) throw Error('Claude invocation failed: '+child.error.code+' (cost unknown)')
  if (child.status !== 0) throw Error('Claude exited unsuccessfully (cost unknown)')
  const result = parse(child.stdout,'Claude envelope')
  const cost = result?.total_cost_usd
  if (!Number.isFinite(cost) || cost < 0) throw Error('Missing or invalid estimated cost')
  try {
    if (cost > budget) throw Error('Estimated budget exceeded')
    if (result.type !== 'result' || result.subtype !== 'success' ||
        result.is_error !== false || typeof result.result !== 'string')
      throw Error('Unsuccessful Claude result')
    const reply = parse(result.result,'Architect response')
    const latest = build()
    if (latest.fingerprint !== request.fingerprint) throw Error('Brief changed during invocation')
    return {estimatedUsd:cost,budgetUsd:budget,review:evaluate(latest,reply)}
  } catch (error) {
    throw Error(error.message+' (estimated USD '+cost+')')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cwd,id,file,live,budget,seconds,...extra] = process.argv.slice(2)
    if (!file || live !== '--live' || !budget || !seconds || extra.length)
      throw Error('Usage: node invoke-architect.mjs <repo> <ID> <criteria.json> --live <USD> <seconds>')
    const build = () => brief(draft(cwd,id),parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''),'criteria'))
    const report = invoke(build,{budget:Number(budget),seconds:Number(seconds),
      executable:process.env.ARCHITECT_CLAUDE_PATH || 'claude'})
    console.log(JSON.stringify(report,null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
