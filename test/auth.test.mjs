import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,createPublicKey} from 'node:crypto'
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {validClientId,authorize} from '../extension/auth.mjs'
const manifest = JSON.parse(readFileSync(new URL('../manifest.template.json',import.meta.url)))
test('初期設定・再設定で拡張 ID を維持し、秘密鍵を保存しない',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'ajisai-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  mkdirSync(join(cwd,'extension'))
  for(const file of ['configure.mjs','manifest.template.json','extension/auth.mjs'])
    cpSync(new URL('../'+file,import.meta.url),join(cwd,file))
  const run=arg=>execFileSync(process.execPath,['configure.mjs',arg],{cwd,encoding:'utf8'})
  const read=()=>JSON.parse(readFileSync(join(cwd,'extension/manifest.json')))
  const output=run('--init')
  const first=read()
  assert.equal(first.oauth2,undefined)
  const key=Buffer.from(first.key,'base64')
  assert.equal(createPublicKey({key,type:'spki',format:'der'}).asymmetricKeyType,'rsa')
  const id=createHash('sha256').update(key).digest('hex').slice(0,32).replace(/./g,c=>'abcdefghijklmnop'[parseInt(c,16)])
  assert.ok(output.includes(id))
  const client='123456789012-example.apps.googleusercontent.com'
  run(client)
  run('--init')
  assert.deepEqual(read(),{...manifest,key:first.key,oauth2:{...manifest.oauth2,client_id:client}})
})
test('公開クライアント ID の形式を確認',()=>{
  assert.ok(validClientId('123456789012-example.apps.googleusercontent.com'))
  for(const v of ['REPLACE_ME.apps.googleusercontent.com','example.com','',undefined])
    assert.equal(validClientId(v),false)
})
test('Chrome の本人認証で両方の権限を確認',async()=>{
  const scopes=manifest.oauth2.scopes
  const identity={getAuthToken:async opts=>{
    assert.deepEqual(opts,{interactive:true})
    return {token:'mock',grantedScopes:scopes}
  }}
  assert.equal(await authorize(identity,scopes),'mock')
  let removed
  identity.removeCachedAuthToken=async ({token})=>{removed=token}
  identity.getAuthToken=async()=>({token:'partial',grantedScopes:scopes.slice(1)})
  await assert.rejects(authorize(identity,scopes),/両方/)
  assert.equal(removed,'partial')
})
