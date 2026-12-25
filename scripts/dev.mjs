// worktree からも主作業ツリーの固定フォルダーに出力する。
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {watch, mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, existsSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {validClientId} from '../extension/auth.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const common = execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:root,encoding:'utf8'}).trim()
const main = dirname(common)
const out = resolve(main,'dist/chrome')
const src = join(root,'extension')
const template = join(root,'manifest.template.json')
const json = file => JSON.parse(readFileSync(file,'utf8'))
function write(file,data) {
  const dest = join(out,file)
  mkdirSync(dirname(dest),{recursive:true})
  writeFileSync(dest+'.tmp',data)
  renameSync(dest+'.tmp',dest)
}
function build() {
  const config = join(out,'manifest.json')
  const previous = json(existsSync(config) ? config : join(main,'extension/manifest.json'))
  if (!previous.key || !validClientId(previous.oauth2?.client_id)) throw Error('先に主作業ツリーで configure.mjs を実行してください。')
  const manifest = json(template)
  manifest.key = previous.key
  manifest.oauth2.client_id = previous.oauth2.client_id
  const stamp = join(out,'revision.txt')
  const previousRevision = existsSync(stamp) ? readFileSync(stamp,'utf8') : ''
  const generated = new Map()
  const files = readdirSync(src).filter(name=>/^[\w-]+\.(m?js|css|html)$/.test(name))
  for (const file of [...files,...Object.values(manifest.icons)]) {
    let data = readFileSync(join(src,file))
    if (file === 'worker.js' || file === 'sync.mjs') data = "import './dev-reload.mjs'\n"+data
    generated.set(file,data)
  }
  const reload = readFileSync(join(root,'scripts/reload.js'),'utf8')
  const moduleFor = revision => 'const revision = '+JSON.stringify(revision)+'\n'+reload
  generated.set('manifest.json',JSON.stringify(manifest,null,2)+'\n')
  generated.set('dev-reload.mjs',moduleFor(previousRevision))
  const changed = [...generated].filter(([file,data])=>{
    const dest = join(out,file)
    return !existsSync(dest) || !readFileSync(dest).equals(Buffer.from(data))
  })
  if (changed.length || !previousRevision) {
    const revision = randomUUID()
    for (const [file,data] of changed) if (file !== 'dev-reload.mjs') write(file,data)
    write('dev-reload.mjs',moduleFor(revision))
    write('revision.txt',revision)
  }
  console.log(manifest.version,out)
}
if (process.argv.includes('--watch')) {
  let timer
  const changed = () => {
    clearTimeout(timer)
    timer = setTimeout(()=>{try { build() } catch (err) { console.error(err.message) }},400)
  }
  watch(src,changed)
  watch(join(src,'icons'),changed)
  watch(root,(_,name)=>{if (name==='manifest.template.json') changed()})
  watch(join(root,'scripts'),(_,name)=>{if (name==='reload.js') changed()})
}
build()
