import {useState} from 'react'
import {View} from 'react-native'
import {type HandleString} from '@atproto/syntax'
import {Trans, useLingui} from '@lingui/react/macro'

import {usePdsClient} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import * as TextField from '#/components/forms/TextField'
import {PlusLarge_Stroke2_Corner0_Rounded as PlusIcon} from '#/components/icons/Plus'
import {Text} from '#/components/Typography'
import {com} from '#/lexicons'
import {type Chat} from '../sdk'
import {fediverseUser} from './Peers'

/**
 * Turn what someone typed into who they mean: a handle into its DID, a DID
 * or a Matrix ID (`@user:server`, someone on another network) as it is, and
 * a fediverse handle (`@user@instance`) into the Matrix ID the bridge knows
 * it by.
 */
export function useResolvePeer() {
  const client = usePdsClient()
  return async (entered: string) => {
    const trimmed = entered.trim()
    if (trimmed.startsWith('@') && trimmed.includes(':')) return trimmed
    const name = trimmed.replace(/^@/, '')
    if (name.includes('@')) return fediverseUser(name)
    if (name.startsWith('did:')) return name
    const resolved = await client.call(com.atproto.identity.resolveHandle, {
      handle: name as HandleString,
    })
    return resolved.did as string
  }
}

/**
 * The (+) of a conversation's header: add someone to the chat by handle.
 */
export function AddPeople({
  chat,
  roomId,
  members,
}: {
  chat: Chat
  roomId: string
  /** Who is in the chat already (DIDs and Matrix IDs). */
  members: string[]
}) {
  const {t: l} = useLingui()
  const control = Dialog.useDialogControl()
  return (
    <>
      <Button
        testID="encryptedAddBtn"
        label={l`Add people to this chat`}
        size="small"
        color="secondary"
        shape="round"
        variant="ghost"
        onPress={() => control.open()}>
        <ButtonIcon icon={PlusIcon} size="md" />
      </Button>
      <Dialog.Outer control={control}>
        <Dialog.Handle />
        <AddPeopleInner
          chat={chat}
          roomId={roomId}
          members={members}
          control={control}
        />
      </Dialog.Outer>
    </>
  )
}

function AddPeopleInner({
  chat,
  roomId,
  members,
  control,
}: {
  chat: Chat
  roomId: string
  members: string[]
  control: Dialog.DialogControlProps
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const resolvePeer = useResolvePeer()
  const [handle, setHandle] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const onAdd = async () => {
    const name = handle.trim()
    if (!name) return
    setBusy(true)
    setError(undefined)
    try {
      const peer = await resolvePeer(name)
      if (members.includes(peer)) {
        setError(l`${name} is already in this chat.`)
      } else if (!(await chat.canChat(peer))) {
        setError(l`${name} has not set up encrypted chat yet.`)
      } else {
        await chat.invite(roomId, peer)
        control.close()
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.ScrollableInner
      label={l`Add people to this chat`}
      style={[a.gap_md]}>
      <Text style={[a.text_2xl, a.font_semi_bold]}>
        <Trans>Add people</Trans>
      </Text>
      <Text style={[a.text_md, t.atoms.text_contrast_medium]}>
        <Trans>
          They will be able to read what is sent from now on, not what was said
          before.
        </Trans>
      </Text>
      <View style={[a.flex_row, a.align_center, a.gap_sm]}>
        <View style={[a.flex_1]}>
          <TextField.Root>
            <TextField.Input
              testID="encryptedAddInput"
              label={l`Handle to add`}
              placeholder={l`e.g. alice.bsky.social`}
              value={handle}
              onChangeText={setHandle}
              onSubmitEditing={() => void onAdd()}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
            />
          </TextField.Root>
        </View>
        <Button
          testID="encryptedAddConfirmBtn"
          label={l`Add to this chat`}
          color="primary"
          size="large"
          disabled={busy || !handle.trim()}
          onPress={() => void onAdd()}>
          <ButtonText>
            <Trans>Add</Trans>
          </ButtonText>
        </Button>
      </View>
      {error && (
        <Text
          testID="encryptedAddError"
          style={[{color: t.palette.negative_500}]}>
          {error}
        </Text>
      )}
      <Dialog.Close />
    </Dialog.ScrollableInner>
  )
}
