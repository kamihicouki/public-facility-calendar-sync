// 開発版のみ。読み込むのはローカルのビルド識別子だけ。
const timer = setInterval(async () => {
  try {
    const response = await fetch(chrome.runtime.getURL('revision.txt'), {cache:'no-store'})
    if (!response.ok || await response.text() === revision) return
    await navigator.locks.request('ajisai-sync',{ifAvailable:true},lock=>{
      if (!lock) return
      clearInterval(timer)
      chrome.runtime.reload()
    })
  } catch {
    // ファイル差し替え中は次回に再確認する。
  }
}, 2000)
