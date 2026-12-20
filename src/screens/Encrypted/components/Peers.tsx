import {View} from 'react-native'
import {moderateProfile} from '@bsky/sdk/moderation'
import {useLingui} from '@lingui/react/macro'

import {createSanitizedDisplayName} from '#/lib/moderation/create-sanitized-display-name'
import {makeProfileLink} from '#/lib/routes/links'
import {sanitizeHandle} from '#/lib/strings/handles'
import {useModerationOpts} from '#/state/preferences/moderation-opts'
import {useProfilesQuery} from '#/state/queries/profile'
import {PreviewableUserAvatar, UserAvatar} from '#/view/com/util/UserAvatar'
import {atoms as a, useTheme} from '#/alf'
import {AvatarBubbles} from '#/components/AvatarBubbles'
import {Link} from '#/components/Link'
import {Text} from '#/components/Typography'
import {type app} from '#/lexicons'

export type Profiles = Map<string, app.bsky.actor.defs.ProfileViewDetailed>

/**
 * The profiles of the DIDs among `peers`, by DID. Someone on another network
 * (a Matrix ID) has none.
 */
export function usePeerProfiles(peers: string[]): Profiles {
  /*
   * ponytail: one getProfiles call, which takes 25 actors; a larger room
   * shows the rest by DID until this pages.
   */
  const dids = [...new Set(peers.filter(p => p.startsWith('did:')))]
    .sort()
    .slice(0, 25)
  const {data} = useProfilesQuery({handles: dids, maintainData: true})
  return new Map(data?.profiles.map(p => [p.did, p]))
}

/**
 * What to call `peer`: their display name, else their handle, else the DID
 * or Matrix ID itself.
 */
export function peerName(peer: string, profiles: Profiles) {
  const profile = profiles.get(peer)
  return profile
    ? createSanitizedDisplayName(profile, true)
    : (fediverseHandle(peer) ?? peer)
}

/**
 * The server name of every fediverse user's Matrix ID (the SDK's
 * `activitypub::DOMAIN`): `user@instance` is `@user.instance:` this, as
 * Bridgy Fed makes such a user `user.instance.ap.brid.gy`.
 */
const FEDIVERSE = ':activitypub.invalid'

/**
 * `@user@instance` for the Matrix ID of a fediverse user, reached through
 * the bridge. The first dot ends the user's name.
 */
export function fediverseHandle(peer: string) {
  if (!peer.startsWith('@') || !peer.endsWith(FEDIVERSE)) return undefined
  const [name, ...instance] = peer.slice(1, -FEDIVERSE.length).split('.')
  return `@${name}@${instance.join('.').replace('/', ':')}`
}

/**
 * The Matrix ID of the fediverse user `user@instance`.
 */
export function fediverseUser(handle: string) {
  const [name, instance] = handle.toLowerCase().split('@')
  return `@${name}.${instance.replace(':', '/')}${FEDIVERSE}`
}

/**
 * The avatar of one peer, as the rest of the app shows it (hover card, link
 * to the profile); the default avatar for someone without a profile.
 */
export function PeerAvatar({
  peer,
  profiles,
  size,
  disableLink = false,
}: {
  peer: string
  profiles: Profiles
  size: number
  disableLink?: boolean
}) {
  const moderationOpts = useModerationOpts()
  const profile = profiles.get(peer)
  return profile && moderationOpts ? (
    <PreviewableUserAvatar
      profile={profile}
      size={size}
      moderation={moderateProfile(profile, moderationOpts).ui('avatar')}
      disableLink={disableLink}
    />
  ) : (
    <UserAvatar type="user" size={size} avatar={null} />
  )
}

/**
 * The avatar of a chat: its one peer's, or a cluster of its members'.
 */
export function PeersAvatar({
  peers,
  profiles,
  size,
}: {
  peers: string[]
  profiles: Profiles
  size: number
}) {
  return peers.length === 1 ? (
    <PeerAvatar peer={peers[0]} profiles={profiles} size={size} disableLink />
  ) : (
    <AvatarBubbles
      size={size}
      profiles={peers.flatMap(p => profiles.get(p) ?? [])}
      count={peers.length}
    />
  )
}

/**
 * Who a chat is with, as the header of a conversation: avatar, name and
 * handle for one peer (a link to their profile), avatars and names for
 * several.
 */
export function PeersHeading({
  peers,
  profiles,
}: {
  peers: string[]
  profiles: Profiles
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const names = peers.map(p => peerName(p, profiles)).join(', ')
  const profile = peers.length === 1 ? profiles.get(peers[0]) : undefined

  const heading = (
    <>
      <PeersAvatar peers={peers} profiles={profiles} size={40} />
      <View style={[a.flex_1]}>
        <Text
          emoji
          numberOfLines={1}
          style={[a.text_lg, a.font_semi_bold, a.flex_shrink]}>
          {names}
        </Text>
        {profile && (
          <Text
            numberOfLines={1}
            style={[a.flex_shrink, a.text_xs, t.atoms.text_contrast_high]}>
            {sanitizeHandle(profile.handle, '@')}
          </Text>
        )}
      </View>
    </>
  )

  return (
    <View
      testID="encryptedPeer"
      style={[a.flex_row, a.align_center, a.gap_md, a.flex_1]}>
      {profile ? (
        <Link
          label={l`View ${names}’s profile`}
          style={[a.flex_row, a.align_center, a.gap_md, a.flex_1]}
          to={makeProfileLink(profile)}>
          {heading}
        </Link>
      ) : (
        heading
      )}
    </View>
  )
}
