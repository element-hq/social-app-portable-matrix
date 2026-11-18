import {useEffect, useRef, useState} from 'react'
import {ScrollView, type TextInput, View} from 'react-native'
import {plural} from '@lingui/core/macro'
import {Trans, useLingui} from '@lingui/react/macro'
import {type NativeStackScreenProps} from '@react-navigation/native-stack'

import {type CommonNavigatorParams} from '#/lib/routes/types'
import {useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import * as Layout from '#/components/Layout'
import {Loader} from '#/components/Loader'
import {Text} from '#/components/Typography'
import {AddPeople, useResolvePeer} from './components/AddPeople'
import {MessageRow} from './components/MessageRow'
import {
  peerName,
  PeersAvatar,
  PeersHeading,
  usePeerProfiles,
} from './components/Peers'
import {type Chat, loadCore, type Message, type RoomInfo} from './sdk'

/**
 * The PLC directory DIDs are resolved against; a local dev network has its
 * own.
 */
const PLC = process.env.EXPO_PUBLIC_PLC_URL || 'https://plc.directory'

/**
 * The DID of a portable-matrix bridge, if chats may include Matrix users.
 */
const BRIDGE = process.env.EXPO_PUBLIC_MATRIX_BRIDGE_DID || undefined

/**
 * A notify relay, for push rather than polling.
 */
const NOTIFY = process.env.EXPO_PUBLIC_MATRIX_NOTIFY_URL || undefined

type Status = 'starting' | 'ready' | 'unsupported' | {error: string}

/**
 * Start the encrypted chat core for the signed-in account. `version` bumps
 * whenever rooms or messages may have changed.
 */
function useChat() {
  const {currentAccount} = useSession()
  const did = currentAccount?.did
  const service = currentAccount?.pdsUrl ?? currentAccount?.service
  const accessJwt = currentAccount?.accessJwt
  const [chat, setChat] = useState<Chat>()
  const [status, setStatus] = useState<Status>('starting')
  const [version, setVersion] = useState(0)
  const token = useRef(accessJwt)
  useEffect(() => {
    token.current = accessJwt
  })

  useEffect(() => {
    if (!did || !service || !token.current) return
    let stale = false
    void (async () => {
      try {
        const core = await loadCore()
        if (!core) return setStatus('unsupported')
        const started = await core.start({
          pds: service.replace(/\/$/, ''),
          plc: PLC,
          did,
          accessJwt: token.current!,
          bridge: BRIDGE,
          notify: NOTIFY,
        })
        if (stale) return
        setChat(started)
        setStatus('ready')
      } catch (e) {
        if (!stale) setStatus({error: String(e)})
      }
    })()
    return () => {
      stale = true
    }
    /*
     * ponytail: each account's core lives for the page's lifetime (the SDK
     * has no teardown here) and is found again on remount.
     */
  }, [did, service])

  useEffect(() => {
    if (chat && accessJwt) chat.setToken(accessJwt)
  }, [chat, accessJwt])

  useEffect(() => chat?.subscribe(() => setVersion(v => v + 1)), [chat])

  return {chat, status, version}
}

function useRooms(chat: Chat, version: number) {
  const [rooms, setRooms] = useState<RoomInfo[]>([])
  useEffect(() => {
    let stale = false
    void chat.rooms().then(r => !stale && setRooms(r))
    return () => {
      stale = true
    }
  }, [chat, version])
  return rooms
}

/**
 * The (+) for the open conversation, once we know who is in it.
 */
function AddToConversation({
  chat,
  roomId,
  version,
}: {
  chat: Chat
  roomId: string
  version: number
}) {
  const room = useRooms(chat, version).find(r => r.id === roomId)
  // Until we have joined, the room is not ours to add to.
  return room && !room.invited ? (
    <AddPeople chat={chat} roomId={roomId} members={room.others} />
  ) : null
}

/**
 * Who the open conversation is with, where the screen's title otherwise is.
 */
function ConversationHeading({
  chat,
  roomId,
  version,
}: {
  chat: Chat
  roomId: string
  version: number
}) {
  const others = useRooms(chat, version).find(r => r.id === roomId)?.others
  const profiles = usePeerProfiles(others ?? [])
  return others ? (
    <PeersHeading peers={others} profiles={profiles} />
  ) : (
    <View style={[a.flex_1]} />
  )
}

export function EncryptedScreen({}: NativeStackScreenProps<
  CommonNavigatorParams,
  'Encrypted'
>) {
  const {chat, status, version} = useChat()
  const [roomId, setRoomId] = useState<string>()

  return (
    <Layout.Screen testID="encryptedScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton
          onPress={e => {
            // From a conversation, back means the chat list.
            if (!roomId) return
            e.preventDefault()
            setRoomId(undefined)
          }}
        />
        {chat && roomId ? (
          <ConversationHeading chat={chat} roomId={roomId} version={version} />
        ) : (
          <Layout.Header.Content>
            <Layout.Header.TitleText>
              <Trans>Encrypted</Trans>
            </Layout.Header.TitleText>
            <Layout.Header.SubtitleText>
              <Trans>End-to-end encrypted, over your PDS</Trans>
            </Layout.Header.SubtitleText>
          </Layout.Header.Content>
        )}
        <Layout.Header.Slot>
          {chat && roomId && (
            <AddToConversation chat={chat} roomId={roomId} version={version} />
          )}
        </Layout.Header.Slot>
      </Layout.Header.Outer>
      <Layout.Content>
        {status === 'starting' ? (
          <View style={[a.p_xl, a.align_center]}>
            <Loader size="lg" />
          </View>
        ) : status === 'unsupported' ? (
          <Text style={[a.p_xl]}>
            <Trans>Encrypted chat is only available on the web for now.</Trans>
          </Text>
        ) : typeof status === 'object' ? (
          <Text style={[a.p_xl]} testID="encryptedError">
            {status.error}
          </Text>
        ) : chat && version >= 0 && chat.locked() ? (
          <Unlock chat={chat} />
        ) : chat && roomId ? (
          <Conversation chat={chat} roomId={roomId} version={version} />
        ) : chat ? (
          <ChatList chat={chat} version={version} onOpen={setRoomId} />
        ) : null}
      </Layout.Content>
    </Layout.Screen>
  )
}

/**
 * This account's encrypted chats belong to an identity made on another
 * device: ask for the recovery key that hands it to this one.
 */
function Unlock({chat}: {chat: Chat}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [key, setKey] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const unlock = (recoveryKey?: string) => {
    setBusy(true)
    setError(undefined)
    chat
      .unlock(recoveryKey)
      .catch(e => setError(String(e)))
      .finally(() => setBusy(false))
  }

  return (
    <View style={[a.p_lg, a.gap_lg]}>
      <Text style={[a.text_md]}>
        <Trans>
          You already use encrypted chat on another device. Enter the recovery
          key shown there to use it here too.
        </Trans>
      </Text>
      <View style={[a.flex_row, a.gap_sm, a.align_center]}>
        <View style={[a.flex_1]}>
          <TextField.Root>
            <TextField.Input
              testID="encryptedRecoveryInput"
              label={l`Recovery key`}
              placeholder={l`Recovery key`}
              value={key}
              onChangeText={setKey}
              onSubmitEditing={() => unlock(key)}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </TextField.Root>
        </View>
        <Button
          testID="encryptedUnlockBtn"
          label={l`Unlock encrypted chat`}
          color="primary"
          size="large"
          disabled={busy || !key.trim()}
          onPress={() => unlock(key)}>
          <ButtonText>
            <Trans>Unlock</Trans>
          </ButtonText>
        </Button>
      </View>
      {error && <Text style={[{color: t.palette.negative_500}]}>{error}</Text>}
      <Text style={[t.atoms.text_contrast_medium]}>
        <Trans>
          Lost the key? You can start afresh, but your other devices and your
          existing encrypted chats will be left behind.
        </Trans>
      </Text>
      <Button
        testID="encryptedResetBtn"
        label={l`Start encrypted chat afresh`}
        color="negative_subtle"
        size="small"
        style={[a.self_start]}
        disabled={busy}
        onPress={() => unlock()}>
        <ButtonText>
          <Trans>Start afresh</Trans>
        </ButtonText>
      </Button>
    </View>
  )
}

function ChatList({
  chat,
  version,
  onOpen,
}: {
  chat: Chat
  version: number
  onOpen: (roomId: string) => void
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const resolvePeer = useResolvePeer()
  const rooms = useRooms(chat, version)
  const [handle, setHandle] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const onStart = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const name = handle.trim().replace(/^@/, '')
      const did = await resolvePeer(handle)
      if (!(await chat.canChat(did))) {
        setError(l`${name} has not set up encrypted chat yet.`)
        return
      }
      onOpen(await chat.chatWith(did))
      setHandle('')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={[a.p_lg, a.gap_lg]}>
      <View style={[a.flex_row, a.gap_sm, a.align_center]}>
        <View style={[a.flex_1]}>
          <TextField.Root>
            <TextField.Input
              testID="encryptedHandleInput"
              label={l`Handle to chat with`}
              placeholder={
                BRIDGE
                  ? l`e.g. alice.bsky.social or @bob:matrix.org`
                  : l`e.g. alice.bsky.social`
              }
              value={handle}
              onChangeText={setHandle}
              onSubmitEditing={() => void onStart()}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </TextField.Root>
        </View>
        <Button
          testID="encryptedStartBtn"
          label={l`Start an encrypted chat`}
          color="primary"
          size="large"
          disabled={busy || !handle.trim()}
          onPress={() => void onStart()}>
          <ButtonText>
            <Trans>Chat</Trans>
          </ButtonText>
        </Button>
      </View>
      {error && <Text style={[{color: t.palette.negative_500}]}>{error}</Text>}
      {rooms.length === 0 && (
        <Text style={[t.atoms.text_contrast_medium]}>
          <Trans>No encrypted chats yet.</Trans>
        </Text>
      )}
      <View>
        {rooms.map(room => (
          <ChatRow key={room.id} room={room} onOpen={onOpen} />
        ))}
      </View>
      <View style={[a.gap_xs, a.pt_lg]}>
        <Text style={[t.atoms.text_contrast_medium]}>
          <Trans>
            Recovery key, to use encrypted chat on your other devices:
          </Trans>
        </Text>
        <Text
          selectable
          testID="encryptedRecoveryKey"
          style={[t.atoms.text_contrast_medium]}>
          {chat.recoveryKey()}
        </Text>
      </View>
    </View>
  )
}

/**
 * A chat in the list, as the app's own DMs list theirs: avatar, who it is
 * with, and their handle.
 */
function ChatRow({
  room,
  onOpen,
}: {
  room: RoomInfo
  onOpen: (roomId: string) => void
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const profiles = usePeerProfiles(room.others)
  const names = room.others.map(p => peerName(p, profiles)).join(', ')
  const profile =
    room.others.length === 1 ? profiles.get(room.others[0]) : undefined
  const members = room.others.length + 1
  return (
    <Button
      testID="encryptedRoom"
      label={l`Open chat with ${names}`}
      onPress={() => onOpen(room.id)}
      style={[a.flex_row, a.align_center, a.gap_md, a.py_md]}>
      <PeersAvatar peers={room.others} profiles={profiles} size={52} />
      <View style={[a.flex_1]}>
        <Text
          emoji
          numberOfLines={1}
          style={[a.text_md, a.font_semi_bold, a.leading_normal]}>
          {names}
        </Text>
        <Text
          numberOfLines={1}
          style={[a.text_sm, t.atoms.text_contrast_medium]}>
          {profile
            ? `@${profile.handle}`
            : room.others.length > 1
              ? plural(members, {one: '# member', other: '# members'})
              : null}
        </Text>
      </View>
      {room.invited && (
        <Text style={[{color: t.palette.primary_500}]}>
          <Trans>Invited you</Trans>
        </Text>
      )}
    </Button>
  )
}

function Conversation({
  chat,
  roomId,
  version,
}: {
  chat: Chat
  roomId: string
  version: number
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState<string>()
  const [text, setText] = useState('')
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const composer = useRef<React.ComponentRef<typeof TextInput>>(null)
  const others = useRooms(chat, version).find(r => r.id === roomId)?.others

  useEffect(() => {
    let stale = false
    /*
     * An invite and the keys to join with arrive separately, so the first
     * attempts to join can be early.
     */
    const attempt = (left: number) => {
      chat.open(roomId).then(
        () => !stale && setOpened(true),
        e => {
          if (stale) return
          if (left > 0) setTimeout(() => attempt(left - 1), 1000)
          else setError(String(e))
        },
      )
    }
    attempt(15)
    return () => {
      stale = true
    }
  }, [chat, roomId])

  // `version` is what makes this re-read on every change.
  const messages: Message[] =
    opened && version >= 0 ? chat.messages(roomId) : []

  const typing = opened && version >= 0 ? chat.typing(roomId) : []

  // Whoever has spoken too: someone may have left since.
  const profiles = usePeerProfiles([
    ...(others ?? []),
    ...messages.filter(m => !m.mine).map(m => m.sender),
  ])
  const isGroup = (others?.length ?? 0) > 1

  const onChangeText = (next: string) => {
    setText(next)
    chat.setTyping(roomId, next.length > 0)
  }

  const onSend = () => {
    const body = text.trim()
    if (!body) return
    onChangeText('')
    // Ready for the next message, however this one was sent.
    composer.current?.focus()
    chat.send(roomId, body).catch(e => setError(String(e)))
  }

  return (
    <View style={[a.p_lg, a.gap_md]}>
      {error && <Text style={[{color: t.palette.negative_500}]}>{error}</Text>}
      {!opened && !error && <Loader size="lg" />}
      <ScrollView
        ref={scroll}
        style={[{maxHeight: 480}]}
        onContentSizeChange={() => scroll.current?.scrollToEnd()}>
        {messages.map((m, i) => (
          <MessageRow
            key={m.key}
            message={m}
            prev={messages[i - 1]}
            next={messages[i + 1]}
            isGroup={isGroup}
            profiles={profiles}
          />
        ))}
      </ScrollView>
      {typing.length > 0 && (
        <View
          testID="encryptedTyping"
          style={[a.flex_row, a.gap_xs, a.align_center]}>
          <Text emoji style={[a.font_semi_bold, t.atoms.text_contrast_medium]}>
            {typing.map(p => peerName(p, profiles)).join(', ')}
          </Text>
          <Text style={[t.atoms.text_contrast_medium]}>
            <Trans comment="Follows the name of whoever is typing">
              is typing…
            </Trans>
          </Text>
        </View>
      )}
      <View style={[a.flex_row, a.gap_sm, a.align_center]}>
        <View style={[a.flex_1]}>
          <TextField.Root>
            <TextField.Input
              testID="encryptedMessageInput"
              label={l`Message`}
              placeholder={l`Write an encrypted message`}
              value={text}
              onChangeText={onChangeText}
              onSubmitEditing={onSend}
              submitBehavior="submit"
              // react-native-web only knows the older spelling.
              blurOnSubmit={false}
              inputRef={composer}
              editable={opened}
            />
          </TextField.Root>
        </View>
        <Button
          testID="encryptedSendBtn"
          label={l`Send message`}
          color="primary"
          size="large"
          disabled={!opened || !text.trim()}
          onPress={onSend}>
          <ButtonText>
            <Trans>Send</Trans>
          </ButtonText>
        </Button>
      </View>
    </View>
  )
}
