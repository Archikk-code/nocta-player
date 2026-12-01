import { webcrypto } from 'node:crypto'

// В nodejs-mobile Node 18, где глобального crypto ещё нет, а ключи друзей (nostr-tools) берут случайность из него.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
