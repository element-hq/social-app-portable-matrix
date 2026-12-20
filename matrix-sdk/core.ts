/**
 * End-to-end encrypted chat for the app's "Encrypted" screen: the matrix
 * rust SDK (wasm), carrying its rooms over the signed-in account's PDS and
 * atproto spaces rather than a Matrix homeserver.
 *
 * This file is not part of the Metro bundle. `build.sh` bundles it, with the
 * SDK's generated bindings, into `public/matrix-sdk/core.js`, which the
 * screen imports at runtime (see `src/screens/Encrypted/sdk.ts`). Everything
 * crossing that boundary is plain data.
 */
import {
  ClientBuilder,
  type ClientInterface,
  IndexedDbStoreBuilder,
  initPlatform,
  LogLevel,
  Membership,
  MessageType,
  MsgLikeKind,
  SlidingSyncVersion,
  type TimelineDiff,
  TimelineDiff_Tags,
  type TimelineInterface,
  TimelineItemContent,
  type TimelineItemInterface,
  uniffiInitAsync,
} from '../../aurora-tachyon/src/index.web'
import {
  type Chat,
  type Message,
  type Options,
  type RoomInfo,
} from '../src/screens/Encrypted/sdk/types'

/** The server name of every atproto user's Matrix id (SDK: `atproto::DOMAIN`). */
const DOMAIN = 'plc.atproto.invalid'
/** Where a device publishes its keys (SDK: `atproto::DEVICE`). */
const DEVICE = 'io.element.portable.device'
/** No homeserver: nothing listens here. */
const NO_HOMESERVER = 'http://127.0.0.1:9'

/*
 * People are DIDs to the app and Matrix IDs to the SDK. Someone on another
 * network, reached through the bridge, is a Matrix ID to both.
 */
const userOf = (peer: string) =>
  peer.startsWith('@') ? peer : `@${peer.replace(/^did:plc:/, '')}:${DOMAIN}`
const didOf = (userId: string) =>
  userId.endsWith(`:${DOMAIN}`)
    ? `did:plc:${userId.slice(1).split(':')[0]}`
    : userId

function deviceIdFor(did: string): string {
  const key = `tachyon-atproto-device:${did}`
  let id = localStorage.getItem(key)
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(10))
    id = Array.from(bytes, b => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[b % 26]).join('')
    localStorage.setItem(key, id)
  }
  return id
}

/** Mirror the SDK's positional timeline diffs into `items`. */
function apply(items: TimelineItemInterface[], diffs: TimelineDiff[]) {
  for (const d of diffs) {
    switch (d.tag) {
      case TimelineDiff_Tags.Set:
        items[d.inner.index] = d.inner.value
        break
      case TimelineDiff_Tags.PushBack:
        items.push(d.inner.value)
        break
      case TimelineDiff_Tags.PushFront:
        items.unshift(d.inner.value)
        break
      case TimelineDiff_Tags.Clear:
        items.length = 0
        break
      case TimelineDiff_Tags.PopFront:
        items.shift()
        break
      case TimelineDiff_Tags.PopBack:
        items.pop()
        break
      case TimelineDiff_Tags.Insert:
        items.splice(d.inner.index, 0, d.inner.value)
        break
      case TimelineDiff_Tags.Remove:
        items.splice(d.inner.index, 1)
        break
      case TimelineDiff_Tags.Truncate:
        items.length = d.inner.length
        break
      case TimelineDiff_Tags.Reset:
        items.splice(0, items.length, ...d.inner.values)
        break
      case TimelineDiff_Tags.Append:
        items.push(...d.inner.values)
        break
    }
  }
}

let initialised: Promise<void> | undefined

/**
 * One client per account for the life of the page. A second one on the same
 * device and store would race the first for every inbound message (each
 * Olm message decrypts once), so the screen remounting must find the one
 * already running.
 */
const running = new Map<string, Promise<Chat>>()

export function start(options: Options): Promise<Chat> {
  let chat = running.get(options.did)
  if (chat) {
    chat.then(
      c => c.setToken(options.accessJwt),
      () => {},
    )
  } else {
    // The SDK's errors carry what went wrong in a field, not their message.
    chat = begin(options).catch((e: unknown) => {
      const msg = (e as {inner?: {msg?: string}})?.inner?.msg
      console.error('matrix core failed to start', msg ?? e)
      throw msg ? new Error(msg) : e
    })
    running.set(options.did, chat)
    chat.catch(() => running.delete(options.did))
  }
  return chat
}

/**
 * Unpublish the account's other devices, for when this one starts a new
 * identity: a peer who finds a device of the old identity published would
 * invite that identity, which this device cannot answer as.
 */
async function retireOtherDevices(
  {pds, did, accessJwt}: Options,
  mine: string,
) {
  const listed = (await (
    await fetch(
      `${pds}/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(did)}&collection=${DEVICE}&limit=100`,
    )
  ).json()) as {records?: {uri: string}[]}
  for (const {uri} of listed.records ?? []) {
    const rkey = uri.split('/').pop()
    if (rkey === mine) continue
    await fetch(`${pds}/xrpc/com.atproto.repo.deleteRecord`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessJwt}`,
      },
      body: JSON.stringify({repo: did, collection: DEVICE, rkey}),
    })
  }
}

async function begin(options: Options): Promise<Chat> {
  initialised ??= uniffiInitAsync().then(() => {
    initPlatform(
      {
        logLevel: LogLevel.Info,
        traceLogPacks: [],
        extraTargets: ['matrix_sdk::photon'],
        writeToStdoutOrSystem: true,
        writeToFiles: undefined,
      },
      true,
    )
  })
  await initialised

  const {pds, plc, did} = options
  // The navigator can keep several instances of the screen mounted.
  const listeners = new Set<() => void>()
  const onChange = () => listeners.forEach(listener => listener())
  const me = userOf(did)
  // ponytail: the store is not encrypted at rest (no passphrase); it would
  // sit in the same origin's storage as the store anyway. Key it from the
  // OS keychain on native.
  const client: ClientInterface = await new ClientBuilder()
    .indexeddbStore(new IndexedDbStoreBuilder(`tachyon-atproto-${did}`))
    // photonEnable sets cross-signing up once the transport can publish it.
    .autoEnableCrossSigning(false)
    .homeserverUrl(NO_HOMESERVER)
    .build()
  await client.restoreSession({
    accessToken: 'atproto',
    refreshToken: undefined,
    userId: me,
    deviceId: deviceIdFor(did),
    homeserverUrl: NO_HOMESERVER,
    oauthData: undefined,
    slidingSyncVersion: SlidingSyncVersion.Stable,
  })
  await client.photonConnectAtproto(
    pds,
    plc,
    did,
    options.accessJwt,
    options.bridge,
    options.notify,
  )
  // No homeserver, so no arbiter: forks resolve by epoch id.
  client.photonSetArbiterRooms(false)
  // Built for what it sets up (the event cache); never started, as there is
  // nothing to sync with.
  const syncService = await client.syncService().withOfflineMode().finish()
  syncService.roomListService()

  const resync = () =>
    client.photonResync().catch(e => console.warn('photon resync failed', e))

  /*
   * The account's devices share one identity, which the first makes and the
   * rest are given with the recovery key (Matrix secret storage, kept in a
   * space of the account's own).
   *
   * ponytail: the key is kept in localStorage so it can be shown again; it
   * guards nothing the unencrypted store beside it does not already hold.
   */
  const KEY = `tachyon-atproto-recovery:${did}`
  let locked = await client.photonNeedsRecovery()
  /** Set the identity up (a new one, unless this device has one) and go. */
  async function enable() {
    await client.photonEnable(true)
    if (!localStorage.getItem(KEY)) {
      localStorage.setItem(KEY, await client.photonCreateRecoveryKey())
    }
    locked = false
    void resync()
    setInterval(() => void resync(), 60_000)
  }
  if (!locked) await enable()
  // ponytail: rooms are polled; the room list service would push changes,
  // but it waits on a sync that never comes.
  setInterval(onChange, 1000)

  const timelines = new Map<
    string,
    {
      timeline: TimelineInterface
      items: TimelineItemInterface[]
      listening: unknown
      typing: string[]
      typingListening: unknown
    }
  >()

  async function follow(roomId: string) {
    const existing = timelines.get(roomId)
    if (existing) return existing
    const room = client.getRoom(roomId)
    if (!room) throw new Error(`no room ${roomId}`)
    const entry = {
      timeline: await room.timeline(),
      items: [] as TimelineItemInterface[],
      listening: undefined as unknown,
      typing: [] as string[],
      typingListening: undefined as unknown,
    }
    timelines.set(roomId, entry)
    /*
     * Held on to for good: the listener is cancelled when its handle is
     * garbage collected.
     */
    entry.listening = await entry.timeline.addListener({
      onUpdate: (diffs: TimelineDiff[]) => {
        apply(entry.items, diffs)
        onChange()
      },
    })
    entry.typingListening = room.subscribeToTypingNotifications({
      call: (userIds: string[]) => {
        entry.typing = userIds.filter(u => u !== me).map(didOf)
        onChange()
      },
    })
    return entry
  }

  async function others(roomId: string): Promise<string[]> {
    const room = client.getRoom(roomId)
    if (!room) return []
    const out: string[] = []
    const iter = await room.members()
    for (;;) {
      const chunk = iter.nextChunk(50)
      if (!chunk || chunk.length === 0) break
      for (const m of chunk) {
        const tag = (m.membership as {tag?: string}).tag
        if (m.userId !== me && (tag === 'Join' || tag === 'Invite')) {
          out.push(didOf(m.userId))
        }
      }
    }
    return out
  }

  const chat: Chat = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async rooms() {
      const out: RoomInfo[] = []
      for (const room of client.rooms()) {
        const membership = room.membership()
        if (
          membership !== Membership.Joined &&
          membership !== Membership.Invited
        ) {
          continue
        }
        const invited = membership === Membership.Invited
        out.push({
          id: room.id(),
          invited,
          // An invite carries the inviter, not the member list.
          others: invited
            ? [(await room.inviter())?.userId].flatMap(u =>
                u ? [didOf(u)] : [],
              )
            : await others(room.id()).catch(() => []),
        })
      }
      return out
    },

    async open(roomId) {
      const room = client.getRoom(roomId)
      if (!room) throw new Error(`no room ${roomId}`)
      if (room.membership() === Membership.Invited) await room.join()
      await follow(roomId)
    },

    messages(roomId) {
      const out: Message[] = []
      for (const item of timelines.get(roomId)?.items ?? []) {
        const event = item.asEvent()
        if (!event || !TimelineItemContent.MsgLike.instanceOf(event.content)) {
          continue
        }
        const kind = event.content.inner.content.kind
        let body: string | undefined
        if (MsgLikeKind.Message.instanceOf(kind)) {
          const type = kind.inner.content.msgType
          if (!MessageType.Text.instanceOf(type)) continue
          body = type.inner.content.body
        } else if (!MsgLikeKind.UnableToDecrypt.instanceOf(kind)) {
          continue
        }
        out.push({
          key: item.uniqueId().id,
          sender: didOf(event.sender),
          mine: event.isOwn,
          body,
          ts: Number(event.timestamp),
        })
      }
      return out
    },

    async send(roomId, text) {
      const {timeline} = await follow(roomId)
      const content = timeline.createMessageContent(
        MessageType.Text.new({content: {body: text, formatted: undefined}}),
      )
      if (!content) throw new Error('createMessageContent failed')
      await timeline.send(content)
    },

    setTyping(roomId, typing) {
      // Best effort, and the SDK spaces repeats out itself.
      void client
        .getRoom(roomId)
        ?.typingNotice(typing)
        .catch(() => {})
    },

    typing: roomId => timelines.get(roomId)?.typing ?? [],

    async chatWith(peer) {
      for (const room of await chat.rooms()) {
        if (room.others.length === 1 && room.others[0] === peer) return room.id
      }
      const roomId = await client.photonCreateRoom(undefined)
      await client.getRoom(roomId)!.inviteUserById(userOf(peer))
      await follow(roomId)
      return roomId
    },

    async invite(roomId, peer) {
      await client.getRoom(roomId)!.inviteUserById(userOf(peer))
      onChange()
    },

    async canChat(peer) {
      // ponytail: taken on trust; the invite fails if the bridge cannot
      // find them.
      if (peer.startsWith('@')) return Boolean(options.bridge)
      try {
        const doc = (await (await fetch(`${plc}/${peer}`)).json()) as {
          service?: {id: string; serviceEndpoint: string}[]
        }
        const host = doc.service?.find(s =>
          s.id.endsWith('#atproto_pds'),
        )?.serviceEndpoint
        if (!host) return false
        const url = `${host}/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(peer)}&collection=${DEVICE}&limit=1`
        const listed = (await (await fetch(url)).json()) as {
          records?: unknown[]
        }
        return (listed.records?.length ?? 0) > 0
      } catch {
        return false
      }
    },

    locked: () => locked,

    async unlock(recoveryKey) {
      if (recoveryKey) {
        await client.photonRecover(recoveryKey.trim())
        localStorage.setItem(KEY, recoveryKey.trim())
      } else {
        await retireOtherDevices(options, deviceIdFor(did))
        localStorage.removeItem(KEY)
      }
      await enable()
      onChange()
    },

    recoveryKey: () => localStorage.getItem(KEY) ?? undefined,

    setToken(accessJwt) {
      client.photonSetAtprotoToken(accessJwt)
    },
  }
  return chat
}

/* How the app's loader (`src/screens/Encrypted/sdk/index.web.ts`) finds us. */
;(globalThis as {__matrixCore?: unknown}).__matrixCore = {start}
