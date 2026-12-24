// 年をまたぐ選択も同じ加減算で扱えるよう、内部では通算月を使う。
export function japanMonth(date = new Date()) {
  const jst = new Date(date.getTime() + 9 * 3600000)
  return jst.getUTCFullYear() * 12 + jst.getUTCMonth()
}

export const monthCode = index => Math.floor(index/12) + String(index%12 + 1).padStart(2,'0')
export const monthLabel = index => Math.floor(index/12) + '年' + (index%12 + 1) + '月'

export function pickMonth(anchor, month) {
  if (anchor === null) return { first:month, last:month, anchor:month }
  return { first:Math.min(anchor,month), last:Math.max(anchor,month), anchor:null }
}

export function rangeLabel({first,last}) {
  if (first === last) return monthLabel(first)
  return monthLabel(first) + '〜' + (Math.floor(first/12) === Math.floor(last/12)
    ? last%12+1+'月' : monthLabel(last))
}

export function monthPicker(root, onChange, today = japanMonth()) {
  let origin = today
  let range = { first:today,last:today+3,anchor:null }
  const grid = root.querySelector('#monthGrid')
  const buttons = Array.from({length:6}, (_,i)=>{
    const button = document.createElement('button')
    button.type = 'button'
    button.onclick = () => {
      range = pickMonth(range.anchor,origin+i)
      onChange()
      draw()
    }
    grid.append(button)
    return button
  })
  function draw() {
    buttons.forEach((button,i)=>{
      const month = origin+i
      const active = month>=range.first && month<=range.last
      button.setAttribute('aria-label',monthLabel(month))
      button.setAttribute('aria-pressed',String(active))
      button.classList.toggle('edge',month===range.first || month===range.last)
      const year = document.createElement('span')
      year.textContent = Math.floor(month/12)+'年'
      button.replaceChildren(year,(month%12+1)+'月')
    })
    root.querySelector('#range').textContent = rangeLabel(range) + '（'+(range.last-range.first+1)+'か月）'
    root.querySelector('#monthHint').textContent = range.anchor === null
      ? '開始月、終了月の順に選択。1か月なら1回で完了。'
      : '単月で同期できます。別の月を押すと範囲になります。'
  }
  for (const b of root.querySelectorAll('[data-shift]')) {
    b.onclick = () => { origin += Number(b.dataset.shift); draw() }
  }
  for (const b of root.querySelectorAll('[data-from]')) {
    b.onclick = () => {
      origin = today
      const first = today+Number(b.dataset.from)
      range = {first,last:first+Number(b.dataset.length)-1,anchor:null}
      onChange()
      draw()
    }
  }
  draw()
  return () => ({first:monthCode(range.first),last:monthCode(range.last),label:rangeLabel(range)})
}
