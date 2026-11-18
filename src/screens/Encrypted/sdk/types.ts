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
  /** The room we share with just `did`, created if there is none. */
  chatWith(did: string): Promise<string>
  /** Whether `did` has a device we can encrypt to. */
  canChat(did: string): Promise<boolean>
  /** The app refreshed its session. */
  setToken(accessJwt: string): void
}

export type Core = {start(options: Options): Promise<Chat>}
