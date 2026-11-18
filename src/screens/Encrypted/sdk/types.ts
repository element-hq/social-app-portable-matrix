/*
 * The plain-data surface of the encrypted chat core (`/matrix-sdk/core.ts`),
 * which is bundled apart from the app and imported at runtime.
 */

export type Options = {
  pds: string
  plc: string
  did: string
  accessJwt: string
}

export type RoomInfo = {
  id: string
  invited: boolean
  /** DIDs of everyone in the room but us (for an invite, the inviter). */
  others: string[]
}

export type Message = {
  key: string
  /** The sender's DID. */
  sender: string
  mine: boolean
  /** Undefined for a message this device cannot decrypt. */
  body: string | undefined
  ts: number
}

export type Chat = {
  /**
   * Call `listener` whenever rooms or messages may have changed, until the
   * returned function is called.
   */
  subscribe(listener: () => void): () => void
  rooms(): Promise<RoomInfo[]>
  /** Join the room if we are invited, and start following its timeline. */
  open(roomId: string): Promise<void>
  messages(roomId: string): Message[]
  send(roomId: string, text: string): Promise<void>
  /** Say whether we are typing in the room. */
  setTyping(roomId: string, typing: boolean): void
  /** DIDs of the others typing in the room now. */
  typing(roomId: string): string[]
  /** The room we share with just `did`, created if there is none. */
  chatWith(did: string): Promise<string>
  /** Whether `did` has a device we can encrypt to. */
  canChat(did: string): Promise<boolean>
  /**
   * Whether the account already has an identity, made on another device,
   * that this device must be given before it can do anything.
   */
  locked(): boolean
  /**
   * Take on the account's identity with its recovery key. Without a key,
   * start a new identity instead: the account's other devices, and the chats
   * they are in, are left behind.
   */
  unlock(recoveryKey?: string): Promise<void>
  /** What another device of this account needs to `unlock`. */
  recoveryKey(): string | undefined
  /** The app refreshed its session. */
  setToken(accessJwt: string): void
}

export type Core = {start(options: Options): Promise<Chat>}
