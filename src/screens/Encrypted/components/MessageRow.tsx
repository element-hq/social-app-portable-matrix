import {View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {atoms as a, useTheme} from '#/alf'
import {isOnlyEmoji} from '#/alf/typography'
import {DateDivider} from '#/components/dms/DateDivider'
import {
  CLUSTERED_MESSAGE_THRESHOLD_MS,
  MESSAGE_GAP_THRESHOLD_MS,
} from '#/components/dms/util'
import {Text} from '#/components/Typography'
import {type Message} from '../sdk'
import {PeerAvatar, peerName, type Profiles} from './Peers'

// As `#/components/dms/MessageItem` has them.
const AVATAR_SIZE = 28
const CLUSTERED_MESSAGE_GAP = 2
const BORDER_RADIUS = 20
const SQUARED_BORDER_RADIUS = 4
const DISPLAY_NAME_INSET = 20

/**
 * Whether `message` and `other` (its neighbour, if any) read as one run:
 * the same sender, minutes apart at most.
 */
export function clustered(message: Message, other?: Message) {
  return (
    !!other &&
    other.sender === message.sender &&
    Math.abs(other.ts - message.ts) <= CLUSTERED_MESSAGE_THRESHOLD_MS
  )
}

/**
 * One message, laid out as the app's own DMs are: runs of a sender's
 * messages close up and square their inner corners, and in a group each run
 * of someone else's starts with their name and ends beside their avatar.
 */
export function MessageRow({
  message,
  prev,
  next,
  isGroup,
  profiles,
}: {
  message: Message
  prev?: Message
  next?: Message
  isGroup: boolean
  profiles: Profiles
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const mine = message.mine
  const first = !clustered(message, prev)
  const last = !clustered(message, next)
  const theirsInGroup = isGroup && !mine
  const top = first ? BORDER_RADIUS : SQUARED_BORDER_RADIUS
  const bottom = last ? BORDER_RADIUS : SQUARED_BORDER_RADIUS
  // Emoji alone are shown large, without a bubble.
  const emojiOnly = !!message.body && isOnlyEmoji(message.body)

  return (
    <>
      {(!prev || message.ts - prev.ts > MESSAGE_GAP_THRESHOLD_MS) && (
        <DateDivider date={new Date(message.ts).toISOString()} />
      )}
      <View
        style={[
          a.relative,
          first ? a.mt_md : {marginTop: CLUSTERED_MESSAGE_GAP},
        ]}>
        {theirsInGroup && last && (
          <View style={[a.absolute, a.bottom_0, a.z_50]}>
            <PeerAvatar
              peer={message.sender}
              profiles={profiles}
              size={AVATAR_SIZE}
            />
          </View>
        )}
        <View style={[theirsInGroup && {paddingLeft: AVATAR_SIZE}]}>
          {theirsInGroup && first && !emojiOnly && (
            <Text
              emoji
              testID="encryptedSender"
              style={[
                a.pt_xs,
                a.pb_2xs,
                a.text_xs,
                t.atoms.text_contrast_medium,
                {paddingLeft: DISPLAY_NAME_INSET},
              ]}>
              {peerName(message.sender, profiles)}
            </Text>
          )}
          <View
            testID="encryptedMessage"
            style={[
              mine ? a.self_end : a.self_start,
              theirsInGroup && a.ml_sm,
              {maxWidth: '80%'},
              !emojiOnly && [
                a.px_md,
                a.py_sm,
                {
                  borderRadius: BORDER_RADIUS,
                  backgroundColor: mine
                    ? t.palette.primary_500
                    : t.palette.contrast_50,
                },
                mine
                  ? {borderTopRightRadius: top, borderBottomRightRadius: bottom}
                  : {borderTopLeftRadius: top, borderBottomLeftRadius: bottom},
              ],
            ]}>
            <Text
              emoji
              style={[
                a.text_md,
                mine && !emojiOnly && {color: t.palette.white},
                emojiOnly && [
                  a.leading_tight,
                  {fontSize: a.text_md.fontSize * 3},
                ],
              ]}>
              {message.body ?? l`Unable to decrypt this message`}
            </Text>
          </View>
        </View>
      </View>
    </>
  )
}
