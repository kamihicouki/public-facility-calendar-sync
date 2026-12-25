import { collect, sourceTab } from './site.mjs'
import { mirror, checkPreview, verifyFullPlan } from './calendar.mjs'

const reuseLimit = 15 * 60 * 1000

export async function verifyBeforeWrite(session, api, status, now = Date.now, getTab = sourceTab) {
  if (session.site?.id !== 'ajisai' || !session.source) throw Error('この入口では照合だけが可能です。')
  const { id, months, rows, confirmed, tabId, source, collectedAt } = session
  const reservations = rows.map(row => row.reservation)
  const deleting = confirmed.some(w => w.event)
  // 表示中のタブを読むだけで、利用者の切り替わりを確認する。
  const step = getTab(tabId,session.site)
  const page = await step()
  if (page.kind !== 'list' || page.source !== source)
    throw Error('元の予約一覧または利用者が変わりました。')

  const age = now() - collectedAt
  if (session.full || deleting && (!Number.isFinite(collectedAt) || !(age >= 0 && age <= reuseLimit))) {
    // 詳細照会で失われたページ送り状態を公式の照会入口から復元する。
    if (session.full) {
      const reopened = await step({action:'refreshList'})
      if (reopened.kind !== 'list' || reopened.source !== source || !months.every(m=>reopened.months.includes(m)))
        throw Error('予約一覧の利用者または取得期間が変わりました。')
    }
    const dates = new Map(reservations.map(r=>[r.id,r.applicationDate]))
    const latest = await collect(step, months, msg => status('反映前の再確認　' + msg), source, session.site?.id, r=>dates.get(r.id))
    if (session.account) for (const row of latest.reservations) row.account = session.account
    const counts = report => report.map(({month,pages,active,cancelled})=>[month,pages,active,cancelled])
    if (JSON.stringify(latest.reservations) !== JSON.stringify(reservations) ||
        JSON.stringify(counts(latest.report)) !== JSON.stringify(counts(session.report)))
      throw Error('予約情報が変わりました。再取得してください。')
  }
  // 予約一覧の経過時間にかかわらず、Google 側は必ず再照合する。
  status('既存予定の変更を確認中…')
  const events = await api.events(id, months)
  if (session.full) {
    if (!session.dedicated) throw Error('専用のカレンダーを選択してください。')
    verifyFullPlan(session,events)
  }
  checkPreview(session, mirror(reservations, events, months, session.site?.id, session.dedicated, session.account))
}
