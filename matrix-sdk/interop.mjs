/*
 * A room shared with Matrix users through the bridge, from the Encrypted
 * tab: a new account starts a chat with the first of PEERS (Matrix ids),
 * adds the rest one at a time, each once the one before has said something,
 * and says hello once the last has. Someone else drives the Matrix clients.
 *
 * Needs what e2e.mjs needs, plus the bridge, and the web app started with
 * EXPO_PUBLIC_MATRIX_BRIDGE_DID (see portable-matrix/ATPROTO.md).
 *
 *   PEERS=@bob:matrix.localhost,@charlie:matrix.localhost HEADED=1 KEEP=1 \
 *     PLAYWRIGHT=../aurora-testing-portable/node_modules/playwright node matrix-sdk/interop.mjs
 *
 * KEEP=1 leaves the window open, relaying lines typed on stdin as messages.
 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import path from 'node:path'
import readline from 'node:readline'

const {chromium} = createRequire(import.meta.url)(
  path.resolve(process.env.PLAYWRIGHT ?? 'playwright'),
)
const APP = process.env.APP ?? 'http://localhost:8081'
const PDS = process.env.PDS ?? 'http://localhost:3000'
const SHOTS = process.env.SHOTS
const PEERS = (process.env.PEERS ?? '').split(',').filter(Boolean)
assert(PEERS.length, 'PEERS: the Matrix ids to share a room with')
const WAIT = 600_000

// HANDLE: an account the PDS already has (password hunter2), in place of a new one.
const handle =
  process.env.HANDLE ?? `alice${Math.random().toString(36).slice(2, 8)}.test`
if (!process.env.HANDLE) {
  const created = await (
    await fetch(`${PDS}/xrpc/com.atproto.server.createAccount`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        handle,
        email: `${handle}@test.com`,
        password: 'hunter2',
      }),
    })
  ).json()
  assert(created.did, `created ${handle}: ${JSON.stringify(created)}`)
}
console.log(`account ${handle}`)

const browser = await chromium.launch({headless: !process.env.HEADED})
const context = await browser.newContext({
  viewport: process.env.HEADED ? null : {width: 1300, height: 900},
})
await context.addInitScript(() =>
  localStorage.setItem('welcomeModalShown', 'true'),
)
const page = await context.newPage()
page.on('pageerror', e => console.log(`pageerror ${e.message}`))
page.on('console', m => {
  if (m.type() === 'error' || process.env.VERBOSE)
    console.log(m.text().slice(0, 400))
})
const shot = name =>
  SHOTS && page.screenshot({path: path.join(SHOTS, `${name}.png`)})
const sees = text =>
  page
    .getByTestId('encryptedMessage')
    .filter({hasText: text})
    .first()
    .waitFor({timeout: WAIT})
const say = async text => {
  await page.getByTestId('encryptedMessageInput').fill(text)
  await page.getByTestId('encryptedSendBtn').click()
}

try {
  // The dev server bundles the app on the first load.
  await page.goto(APP, {timeout: 600_000})
  await page.getByRole('button', {name: 'Sign in'}).first().click()
  await page.getByTestId('selectServiceButton').click()
  await page.getByTestId('manualSelectBtn').click()
  await page.getByTestId('customServerTextInput').fill(PDS)
  await page.getByTestId('doneBtn').click()
  await page.getByTestId('loginUsernameInput').fill(handle)
  await page.getByTestId('loginPasswordInput').fill('hunter2')
  await page.getByTestId('loginNextButton').click()
  await page.getByRole('link', {name: /Encrypted/}).click({timeout: 60_000})
  await page.getByTestId('encryptedHandleInput').waitFor({timeout: 90_000})
  console.log('signed in')

  const [first, ...rest] = PEERS
  await page.getByTestId('encryptedHandleInput').fill(first)
  await page.getByTestId('encryptedStartBtn').click()
  await page.getByTestId('encryptedMessageInput').waitFor({timeout: WAIT})
  console.log(`invited ${first}`)
  let n = 0
  for (const peer of rest) {
    // Whatever the last one says first shows they are in.
    await page.getByTestId('encryptedMessage').nth(n++).waitFor({timeout: WAIT})
    console.log('heard from the last one invited')
    await page.getByTestId('encryptedAddBtn').click()
    await page.getByTestId('encryptedAddInput').fill(peer)
    await page.getByTestId('encryptedAddConfirmBtn').click()
    console.log(`invited ${peer}`)
  }
  await page.getByTestId('encryptedMessage').nth(n).waitFor({timeout: WAIT})
  await say('hello from bluesky')
  await sees('hello from bluesky')
  console.log('said hello')
  await shot('interop')
} catch (e) {
  await shot('interop-failed')
  // A window someone is watching stays open whatever went wrong.
  if (!process.env.KEEP) {
    await browser.close()
    throw e
  }
  console.log(`failed: ${e.message}`)
}
if (process.env.KEEP) {
  for await (const line of readline.createInterface({input: process.stdin})) {
    if (line === 'shot') await shot('interop')
    else if (line.trim()) await say(line).catch(e => console.log(e.message))
  }
}
await browser.close()
