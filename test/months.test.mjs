import test from 'node:test'
import assert from 'node:assert/strict'
import {japanMonth, monthCode, pickMonth, rangeLabel} from '../extension/months.mjs'

const dec = 2026*12+11
test('日本時間で月の境界と年越しを判定',()=>{
  assert.equal(japanMonth(new Date('2026-12-31T14:59:59Z')),dec)
  assert.equal(japanMonth(new Date('2026-12-31T15:00:00Z')),dec+1)
  assert.equal(monthCode(dec),'202612')
  assert.equal(monthCode(dec+1),'202701')
})
test('最初のクリックだけでも単月を取得可能',()=>{
  const jan=pickMonth(null,dec+1)
  assert.equal(rangeLabel(jan),'2027年1月')
  assert.equal(jan.first,jan.last)
  assert.equal(pickMonth(jan.anchor,dec+1).anchor,null)
})
test('1月〜3月を逆順に選んでも同じ範囲にし次の選択でリセット',()=>{
  const range=pickMonth(dec+3,dec+1)
  assert.deepEqual(range,pickMonth(dec+1,dec+3))
  assert.equal(rangeLabel(range),'2027年1月〜3月')
  assert.equal(rangeLabel(pickMonth(range.anchor,dec)),'2026年12月')
})
test('年をまたぐ半年を年付きで表示',()=>{
  const half=pickMonth(dec,dec+5)
  assert.equal(rangeLabel(half),'2026年12月〜2027年5月')
  assert.equal(monthCode(half.last),'202705')
})
