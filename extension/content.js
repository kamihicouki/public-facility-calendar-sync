(async () => {
  try {
    const mod = await import(chrome.runtime.getURL('assist-content.mjs'))
    await mod.boot()
  } catch (err) {
    console.warn('[ajisai-assist] failed to load content module:', err?.message || err)
  }
})()
