'use strict'

// https://docs.gengen.farm/api-reference/credit-balance
// https://docs.gengen.farm/api-reference/material-upload
const base = 'https://gengen.farm/v1'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function auth(key) {
  if (typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)) {
    throw new Error('Enter your GenGen API key.')
  }
  return { Authorization: 'Bearer ' + key.trim() }
}

async function request(url, init, action, timeout = 20000) {
  let response
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  } catch (err) {
    throw new Error(action + (err.name === 'TimeoutError' ? ' timed out.' : ' failed. Check your connection and try again.'))
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    const code = response.status
    const message = {
      401: 'GenGen could not verify your API key.',
      403: 'GenGen denied access. Check your key and permissions.',
      413: 'The reference is too large for GenGen.',
      415: 'GenGen does not support this file format.',
      429: 'Too many requests. Wait a moment and try again.'
    }[code]
    const error = new Error(message || action + ' failed (HTTP ' + code + ').')
    error.status = code
    throw error
  }
  try {
    const body = await response.text()
    return body ? JSON.parse(body) : null
  } catch {
    throw new Error(action + ' returned an unreadable response.')
  }
}

async function balance(key) {
  const headers = auth(key)
  let data
  for (let attempt = 0; attempt < 3; ++attempt) {
    try {
      data = await request(base + '/credits/balance', { headers }, 'Balance check')
      break
    } catch (err) {
      if (attempt === 2 || ![500, 503].includes(err.status)) throw err
      await sleep(350 * (attempt + 1))
    }
  }
  if (!Array.isArray(data?.wallets) || !data.wallets.length ||
      data.wallets.some(wallet => !Number.isFinite(wallet?.availableCredits))) {
    throw new Error('GenGen did not provide an available credit balance.')
  }
  const wallets = data.wallets.map(({ billingScope, availableCredits, reservedCredits, totalCredits }) =>
    ({ billingScope, availableCredits, reservedCredits, totalCredits }))
  // GenGen charges a single wallet per job. Never combine personal and team balances.
  const credits = wallets[0].availableCredits
  // Approximate display conversion from the playground. The API reports credits only.
  return { credits, wallets, usd: credits / 40, usdEstimated: true }
}

function httpsUrl(value) {
  let url
  try { url = new URL(value) } catch {}
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new Error('GenGen returned an invalid material link.')
  }
  return url.href
}

async function upload(key, buffer, filename, mime) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('The reference file is empty.')
  const contentType = String(mime || '').toLowerCase().split(';')[0].trim()
  if (!/^(image|video|audio)\/[a-z0-9.+-]+$/.test(contentType)) throw new Error('Choose an image, video or audio file.')
  const name = String(filename || 'reference').split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '').slice(-200) || 'reference'
  const session = await request(base + '/uploads', {
    method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: name, contentType })
  }, 'Starting the upload')
  // The signed destination receives only the media, never the workspace key.
  const result = await request(httpsUrl(session?.uploadUrl), {
    method: 'PUT', headers: { 'Content-Type': contentType }, body: buffer
  }, 'Reference upload', 600000)
  return httpsUrl(result?.metadata?.url || session?.url)
}

module.exports = { balance, upload }
