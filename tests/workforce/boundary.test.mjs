import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { configuration } from './boundary.mjs'

const cli=fileURLToPath(new URL('./boundary.mjs',import.meta.url))
test('fixed guest settings exclude mappings and disable redirection',()=>{
  const xml=configuration()
  for (const key of ['Networking','vGPU','ClipboardRedirection','AudioInput','VideoInput','PrinterRedirection']) {
    assert.ok(xml.includes('<'+key+'>Disable</'+key+'>'))
    assert.equal(xml.split('<'+key+'>').length,2)
  }
  assert.match(xml,/<ProtectedClient>Enable<\/ProtectedClient>/)
  assert.doesNotMatch(xml,/MappedFolder|HostFolder|SandboxFolder|https?:|EncodedCommand/i)
  assert.equal(xml.split('<Command>').length,2)
})
test('guest probe is fixed, readable and only reports selected indicators',()=>{
  const xml=configuration()
  assert.ok(xml.includes('GetAllNetworkInterfaces'))
  assert.ok(xml.includes('Get-ChildItem Env:'))
  assert.ok(xml.includes('DriveInfo'))
  assert.ok(xml.includes('Get-Command'))
  assert.ok(xml.includes('BLOCKED'))
  assert.ok(xml.includes('no dispatch'))
  assert.doesNotMatch(xml,/\.Value|Invoke-Expression|Invoke-WebRequest|Start-Process/)
})
test('generator never launches, embeds host inputs or overwrites a file',t=>{
  const dir=mkdtempSync(join(tmpdir(),'boundary test '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'private-name.wsb')
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',
    env:{...process.env,TEST_API_KEY:'HOST_SENTINEL'}})
  assert.equal(run(path,'extra').status,1)
  assert.equal(run(path+'.txt').status,1)
  const first=run(path)
  assert.equal(first.status,0)
  assert.deepEqual(JSON.parse(first.stdout),{mode:'configuration-only',guestVerified:false,dispatchAllowed:false})
  assert.equal(run(path).status,1)
  const xml=readFileSync(path,'utf8')
  assert.equal(xml,configuration())
  assert.doesNotMatch(xml,/HOST_SENTINEL|private-name/)
})
