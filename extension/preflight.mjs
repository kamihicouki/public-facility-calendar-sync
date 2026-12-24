import { collect, sourceTab } from './site.mjs'
import { mirror, checkPreview } from './calendar.mjs'

const reuseLimit = 15 * 60 * 1000

export async function verifyBeforeWrite(session, api, status, now = Date.now, getTab = sourceTab) {
  if (session.site && (session.site.id !== 'ajisai' || !session.source)) throw Error('この入口では照合だけが可能です。')
  const { id, months, rows, confirmed, tabId, source, collectedAt } = session
  const reservations = rows.map(row => row.reservation)
  const deleting = confirmed.some(w => w.event)
  if (session.site || deleting) {
    // 表示中のタブを読むだけで、利用者の切り替わりを確認する。
    const step = getTab(tabId,session.site)
    const page = await step()
    if (page.kind !== 'list' || page.source !== source)
      throw Error('元の予約一覧または利用者が変わりました。')

    const age = now() - collectedAt
    if (deleting && (!Number.isFinite(collectedAt) || !(age >= 0 && age <= reuseLimit))) {
      const latest = await collect(step, months, msg => status('削除前の再確認　' + msg), source, session.site?.id)
      if (session.account) for (const row of latest.reservations) row.account = session.account
      if (JSON.stringify(latest.reservations) !== JSON.stringify(reservations) ||
          JSON.stringify(latest.report) !== JSON.stringify(session.report))
        throw Error('予約情報が変わりました。再取得してください。')
    }
  }
  // 予約一覧の経過時間にかかわらず、Google 側は必ず再照合する。
  status('既存予定の変更を確認中…')
  const events = await api.events(id, months)
  checkPreview(session, mirror(reservations, events, months, session.site?.id, session.dedicated, session.account))
}
