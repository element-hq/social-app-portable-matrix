import {type Core} from './types'

export type * from './types'

let loading: Promise<Core> | undefined

/**
 * The encrypted chat core, built by `/matrix-sdk/build.sh` into `/public`.
 * Loaded with a module script rather than imported, so that Metro never sees
 * the 40MB of wasm and generated bindings behind it; the script leaves
 * itself on `globalThis.__matrixCore`.
 */
export function loadCore(): Promise<Core | undefined> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.type = 'module'
    script.src = '/matrix-sdk/core.js'
    script.onload = () =>
      resolve((globalThis as {__matrixCore?: Core}).__matrixCore!)
    script.onerror = () =>
      reject(new Error('The encrypted chat core is not built'))
    document.head.appendChild(script)
  })
  return loading
}
