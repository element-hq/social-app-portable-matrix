/*
 * The one check of the Encrypted tab: two accounts, each signed in to the
 * web app in their own browser context, exchange messages, and what their
 * PDS holds of it is not the plaintext.
 *
 * The accounts are new every run: one that already has a device would ask
 * for its recovery key.
 *
 * Needs the mock network (`pnpm e2e:mock-server`, then
 * `curl -X POST 'localhost:1986/?users&follows&posts'`), the built core
 * (`matrix-sdk/build.sh`) and the web app in e2e mode on :8081 with
 * EXPO_PUBLIC_PLC_URL=http://localhost:3001 and EXPO_PUBLIC_BLUESKY_PROXY_DID=did:plc:bw7ad3erl7btq6qwf66yqiov. Playwright is borrowed:
 *
 *   PLAYWRIGHT=../aurora-testing-portable/node_modules/playwright node matrix-sdk/e2e.mjs
 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import path from 'node:path'

const {chromium} = createRequire(import.meta.url)(
  path.resolve(process.env.PLAYWRIGHT ?? 'playwright'),
)
const APP = process.env.APP ?? 'http://localhost:8081'
const PDS = process.env.PDS ?? 'http://localhost:3000'
const SHOTS = process.env.SHOTS

const browser = await chromium.launch({headless: !process.env.HEADED})

const xrpc = async (nsid, init, query = '') =>
  (await fetch(`${PDS}/xrpc/${nsid}${query}`, init)).json()

/** A new account `<name><random>.test`. */
async function account(name) {
  const handle = `${name}${Math.random().toString(36).slice(2, 8)}.test`
  const created = await xrpc('com.atproto.server.createAccount', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      handle,
      email: `${handle}@test.com`,
      password: 'hunter2',
    }),
  })
  assert(created.did, `created ${handle}: ${JSON.stringify(created)}`)
  return {handle, ...created}
}

/**
 * Sign in on a new device, as far as the Encrypted screen showing `shown`
 * (the chat list, unless the account already has a device).
 */
async function signIn(name, handle, shown = 'encryptedHandleInput') {
  const context = await browser.newContext({
    viewport: {width: 1300, height: 900},
  })
  // The welcome modal would otherwise open over the sign-in form.
  await context.addInitScript(() =>
    localStorage.setItem('welcomeModalShown', 'true'),
  )
  const page = await context.newPage()
  page.on('pageerror', e => console.log(`[${name}] pageerror ${e.message}`))
  page.on('console', m => {
    if (m.type() === 'error') console.log(`[${name}] ${m.text().slice(0, 300)}`)
  })
  await page.goto(APP)
  await page.getByRole('button', {name: 'Sign in'}).first().click()
  await page.getByTestId('selectServiceButton').click()
  await page.getByTestId('manualSelectBtn').click()
  await page.getByTestId('customServerTextInput').fill(PDS)
  await page.getByTestId('doneBtn').click()
  await page.getByTestId('loginUsernameInput').fill(handle)
  await page.getByTestId('loginPasswordInput').fill('hunter2')
  await page.getByTestId('loginNextButton').click()
  await page.getByRole('link', {name: /Encrypted/}).click({timeout: 60_000})
  // The core is up (keys published, inbox space made) once the list shows.
  await page.getByTestId(shown).waitFor({timeout: 90_000})
  // Leaving the screen and coming back must find the same client running,
  // not start a second one on the same device.
  await page.getByRole('link', {name: 'Home'}).first().click()
  await page.getByRole('link', {name: /Encrypted/}).click()
  await page.getByTestId(shown).waitFor()
  return page
}

async function say(page, text) {
  await page.getByTestId('encryptedMessageInput').fill(text)
  await page.getByTestId('encryptedSendBtn').click()
}

const sees = (page, text) =>
  page
    .getByTestId('encryptedMessage')
    .filter({hasText: text})
    .waitFor({timeout: 60_000})

const pages = {}
try {
  const [a, b] = await Promise.all([account('alice'), account('bob')])
  const [alice, bob] = await Promise.all([
    signIn('alice', a.handle),
    signIn('bob', b.handle),
  ])
  Object.assign(pages, {alice, bob})

  await alice.getByTestId('encryptedHandleInput').fill(b.handle)
  await alice.getByTestId('encryptedStartBtn').click()
  await alice.getByTestId('encryptedMessageInput').waitFor({timeout: 60_000})
  await alice.getByTestId('encryptedPeer').getByText(b.handle).first().waitFor()
  await say(alice, 'hi bob, this is secret')
  // Her own message shows without leaving the conversation.
  await sees(alice, 'hi bob, this is secret')

  // The invite says who it is from.
  const invite = bob.getByTestId('encryptedRoom').filter({hasText: a.handle})
  await invite.click({timeout: 60_000})
  await sees(bob, 'hi bob, this is secret')
  await bob.getByTestId('encryptedPeer').getByText(a.handle).first().waitFor()
  // Alice sees bob typing, by name, until he sends.
  await bob.getByTestId('encryptedMessageInput').fill('hi alice')
  await alice.getByTestId('encryptedTyping').getByText(b.handle).waitFor()
  // Enter sends and leaves the composer focused for the next message.
  await bob.getByTestId('encryptedMessageInput').fill('hi alice, so is this')
  await bob.keyboard.press('Enter')
  await bob.keyboard.type('and this')
  await bob.keyboard.press('Enter')
  await sees(alice, 'and this')
  await alice.getByTestId('encryptedTyping').waitFor({state: 'detached'})
  await sees(bob, 'hi alice, so is this')
  await sees(alice, 'hi alice, so is this')

  // Both reload: the same devices come back from their stores and carry on.
  await Promise.all([alice.reload(), bob.reload()])
  await alice.getByTestId('encryptedRoom').first().click({timeout: 90_000})
  await bob.getByTestId('encryptedRoom').first().click({timeout: 90_000})
  await sees(alice, 'hi alice, so is this')
  await say(alice, 'still here')
  await sees(bob, 'still here')
  // Alice's second device: the same identity, given by the recovery key,
  // so it is in her chat with bob without anyone inviting it.
  await alice
    .getByTestId('encryptedScreen')
    .getByRole('button', {name: 'Go back'})
    .click()
  const key = await alice.getByTestId('encryptedRecoveryKey').innerText()
  assert(key.length > 20, `a recovery key: ${key}`)
  const phone = await signIn('phone', a.handle, 'encryptedRecoveryInput')
  pages.phone = phone
  await phone.getByTestId('encryptedRecoveryInput').fill(key)
  await phone.getByTestId('encryptedUnlockBtn').click()
  await phone.getByTestId('encryptedRoom').first().click({timeout: 90_000})
  await phone.getByTestId('encryptedPeer').getByText(b.handle).first().waitFor()
  await say(bob, 'to both of you')
  await sees(phone, 'to both of you')
  await say(phone, 'from my phone')
  await sees(bob, 'from my phone')
  await alice.getByTestId('encryptedRoom').first().click()
  await sees(alice, 'from my phone')

  if (SHOTS) await alice.screenshot({path: path.join(SHOTS, 'direct.png')})

  // A third joins: alice adds carol with the (+), which makes the chat a
  // group, where whoever spoke is named.
  const c = await account('carol')
  const carol = await signIn('carol', c.handle)
  pages.carol = carol
  await alice.getByTestId('encryptedAddBtn').click()
  await alice.getByTestId('encryptedAddInput').fill(b.handle)
  await alice.getByTestId('encryptedAddConfirmBtn').click()
  await alice.getByTestId('encryptedAddError').waitFor()
  await alice.getByTestId('encryptedAddInput').fill(c.handle)
  await alice.getByTestId('encryptedAddConfirmBtn').click()
  await alice.getByTestId('encryptedAddInput').waitFor({state: 'detached'})
  await alice.getByTestId('encryptedPeer').getByText(c.handle).waitFor()
  await carol.getByTestId('encryptedRoom').first().click({timeout: 90_000})
  await carol.getByTestId('encryptedMessageInput').waitFor({timeout: 60_000})
  await say(carol, 'hello, I am new')
  await sees(alice, 'hello, I am new')
  await sees(bob, 'hello, I am new')
  await bob.getByTestId('encryptedSender').getByText(c.handle).waitFor()
  await say(bob, 'welcome carol')
  await sees(carol, 'welcome carol')
  await carol.getByTestId('encryptedSender').getByText(b.handle).waitFor()
  // What was said before she came is not hers to read.
  assert.equal(await carol.getByText('this is secret').count(), 0)

  if (SHOTS) {
    await alice.screenshot({path: path.join(SHOTS, 'alice.png')})
    await bob.screenshot({path: path.join(SHOTS, 'bob.png')})
  }

  // What alice's PDS holds of her side: letters in bob's inbox space.
  const space = `at://${b.did}/space/io.element.portable.inbox/self`
  const stored = await xrpc(
    'com.atproto.space.listRecords',
    {headers: {authorization: `Bearer ${a.accessJwt}`}},
    `?space=${encodeURIComponent(space)}&repo=${a.did}&limit=100`,
  )
  assert(stored.records.length > 0, 'alice wrote letters to bob')
  const raw = JSON.stringify(stored)
  assert(!raw.includes('this is secret'), 'the PDS holds no plaintext')
  assert(raw.includes('m.room.encrypted'), 'the letters are Olm ciphertext')
  console.log(`ok: ${stored.records.length} letters on the PDS, none readable`)
} catch (e) {
  // What each of them was looking at.
  for (const [name, page] of Object.entries(pages)) {
    const text = await page.getByTestId('encryptedScreen').innerText()
    console.log(`[${name}] screen: ${JSON.stringify(text)}`)
  }
  throw e
} finally {
  await browser.close()
}
