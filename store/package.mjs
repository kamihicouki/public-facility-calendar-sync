// ストア初回登録は下書き専用。発行されたストア ID に紐づけた OAuth 設定で配布版を作る。
import {mkdtemp, readFile, writeFile, cp, rm, mkdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {validClientId} from '../extension/auth.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const manifest = JSON.parse(await readFile(join(root,'manifest.template.json')))
const draft = process.argv[2] === '--draft'
if (draft) {
  delete manifest.oauth2
  manifest.version = '0.4.99'
} else {
  const client = process.env.STORE_CLIENT_ID
  if (!validClientId(client)) throw Error('ストア版の STORE_CLIENT_ID を指定してください。')
  manifest.oauth2.client_id = client
}
const tmp = await mkdtemp(join(tmpdir(),'facility-'))
try {
  const files = ['assist-content.mjs','assist-core.mjs','auth.mjs','calendar.mjs','content.js','dom-capture.mjs','format.mjs','instant-sync.mjs','months.mjs','preflight.mjs','regions.mjs','settings.mjs','site.mjs','style.css',
    'sync.html','sync.mjs','worker.js', ...Object.values(manifest.icons)]
  for (const file of files) await cp(join(root,'extension',file),join(tmp,file))
  await writeFile(join(tmp,'manifest.json'), JSON.stringify(manifest,null,2))
  await mkdir(join(root,'dist'),{recursive:true})
  const out = join(root,'dist',draft?'draft.zip':'facility-sync-'+manifest.version+'.zip')
  await rm(out,{force:true})
  execFileSync('zip',['-Xq',out,'manifest.json',...files],{cwd:tmp})
  console.log(out)
} finally {
  await rm(tmp,{recursive:true,force:true})
}
