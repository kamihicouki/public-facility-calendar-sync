import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

test('開発版はビルド変更時だけ再読み込みし、同期中は延期する', async()=>{
  let tick, busy=true, revision='a', reloads=0
  const runtime={getURL:file=>'chrome-extension://test/'+file,reload:()=>reloads++}
  const context={
    chrome:{runtime},revision,
    setInterval:fn=>{tick=fn},clearInterval:()=>{},
    fetch:async url=>{
      assert.equal(url,'chrome-extension://test/revision.txt')
      return new Response(revision)
    },
    navigator:{locks:{request:async (key,opts,callback)=>{
      assert.equal(key,'ajisai-sync')
      assert.equal(opts.ifAvailable,true)
      callback(!busy)
    }}}
  }
  runInNewContext(readFileSync(new URL('../scripts/reload.js',import.meta.url),'utf8'),context)
  await tick()
  revision='b'
  await tick()
  assert.equal(reloads,0)
  busy=false
  await tick()
  assert.equal(reloads,1)
})

import {execFileSync,spawn} from 'node:child_process'
import {cpSync,mkdtempSync,rmSync,appendFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createInterface} from 'node:readline'

test('監視ビルドで固定出力先と認証設定を維持し、変更がなければ再読み込みしない',{timeout:30000},async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'ajisai-dev-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const run=(cmd,...args)=>execFileSync(cmd,args,{cwd})
  run('git','init','-q')
  for(const file of ['scripts','manifest.template.json','configure.mjs','extension'])
    cpSync(new URL('../'+file,import.meta.url),join(cwd,file),{recursive:true,filter:path=>!path.endsWith('/manifest.json')})
  run(process.execPath,'configure.mjs','--init')
  run(process.execPath,'configure.mjs','123-test.apps.googleusercontent.com')
  const output=file=>readFileSync(join(cwd,'dist/chrome',file),'utf8')
  const build=()=>run(process.execPath,'scripts/dev.mjs')
  build()
  const initial=output('revision.txt')
  const watcher=spawn(process.execPath,['scripts/dev.mjs','--watch'],{cwd})
  t.after(()=>watcher.kill())
  const lines=createInterface({input:watcher.stdout})[Symbol.asyncIterator]()
  await lines.next()
  assert.equal(output('revision.txt'),initial)
  const manifest=JSON.parse(output('manifest.json'))
  assert.deepEqual(manifest,JSON.parse(readFileSync(join(cwd,'extension/manifest.json'))))
  appendFileSync(join(cwd,'extension/style.css'),'\n/* watch-test */')
  await lines.next()
  assert.match(output('style.css'),/watch-test/)
  assert.notEqual(output('revision.txt'),initial)
  assert.deepEqual(JSON.parse(output('manifest.json')),manifest)
})
