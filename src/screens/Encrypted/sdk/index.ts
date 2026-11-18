import {type Core} from './types'

export type * from './types'

/**
 * The encrypted chat core. Web only so far: the SDK is loaded as wasm, and
 * native needs its uniffi bindings built as a native module.
 */
export function loadCore(): Promise<Core | undefined> {
  return Promise.resolve(undefined)
}
