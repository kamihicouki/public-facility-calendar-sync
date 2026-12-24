import { collect, sourceTab } from './site.mjs'
import { mirror, checkPreview } from './calendar.mjs'

const reuseLimit = 15 * 60 * 1000

export async function verifyBeforeWrite(session, api, status, now = Date.now, getTab = sourceTab) {
  const { id, months, rows, confirmed, tabId, source, collectedAt } = session
  const reservations = rows.map(row => row.reservation)
  if (confirmed.some(w => w.event)) {
    // 表示中のタブを読むだけで、利用者の切り替わりを確認する。
    const step = getTab(tabId)
    const page = await step()
    if (page.kind !== 'list' || page.source !== source)
      throw Error('元の予約一覧または利用者が変わりました。')

    const age = now() - collectedAt
    if (!Number.isFinite(collectedAt) || !(age >= 0 && age <= reuseLimit)) {
      const latest = await collect(step, months, msg => status('削除前の再確認　' + msg), source)
      if (JSON.stringify(latest.reservations) !== JSON.stringify(reservations) ||
          JSON.stringify(latest.report) !== JSON.stringify(session.report))
        throw Error('予約情報が変わりました。再取得してください。')
    }
  }
  // 予約一覧の経過時間にかかわらず、Google 側は必ず再照合する。
  status('既存予定の変更を確認中…')
  const events = await api.events(id, months)
  checkPreview(session, mirror(reservations, events, months))
}
