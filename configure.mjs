// 公開鍵のみを保存し、読み込み場所が変わっても拡張 ID を維持する。
import { createHash, generateKeyPairSync } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { validClientId } from './extension/auth.mjs'

const file = new URL('./extension/manifest.json', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('./manifest.template.json', import.meta.url), 'utf8'))
const arg = process.argv[2]?.trim()
if (arg !== '--init' && !validClientId(arg)) {
  console.error('node configure.mjs --init または node configure.mjs <OAuthクライアントID> を実行してください。')
  process.exit(1)
}
let previous
try {
  previous = JSON.parse(await readFile(file, 'utf8'))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
if (previous && !previous.key) throw Error('既存の manifest.json に公開鍵がありません。設定を確認してください。')
if (!previous && arg !== '--init') throw Error('先に node configure.mjs --init を実行してください。')
manifest.key = previous?.key ?? generateKeyPairSync('rsa', {modulusLength:2048})
  .publicKey.export({type:'spki',format:'der'}).toString('base64')
const id = createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex')
  .slice(0,32).replace(/./g, c => 'abcdefghijklmnop'[parseInt(c,16)])
const client = arg === '--init' ? previous?.oauth2?.client_id : arg
if (client) manifest.oauth2.client_id = client
else delete manifest.oauth2
await writeFile(file, JSON.stringify(manifest, null, 2) + '\n')
console.log('Chrome 拡張 ID', id)
console.log(client ? '設定済みです。Chrome で extension を読み込んでください。' :
  'この ID を Google Cloud に登録し、発行されたクライアント ID で再度設定してください。')
