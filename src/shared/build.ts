/**
 * Значения, которые подставляет сборка, а не код в репозитории: локально из `.env`, в GitHub Actions из секретов
 * репозитория (см. `.env.example`). Без них программа работает, только без статуса в Discord, без отметок
 * разработчику и без карточки разработчика в «О программе».
 */
declare const __NOCTA_DISCORD_APP_ID__: string | undefined
declare const __NOCTA_DEVELOPER_PUBKEY__: string | undefined

const pick = (value: unknown, rule: RegExp): string => (typeof value === 'string' && rule.test(value) ? value : '')

/** ID приложения Nocta в Discord Developer Portal: число из 17–20 цифр. */
export const BUILD_DISCORD_APP_ID = /* @__PURE__ */ pick(typeof __NOCTA_DISCORD_APP_ID__ === 'string' ? __NOCTA_DISCORD_APP_ID__ : '', /^\d{17,20}$/)
/** Открытый ключ разработчика (hex): адресат отметок и карточка в «О программе». */
export const BUILD_DEVELOPER_PUBKEY = /* @__PURE__ */ pick(typeof __NOCTA_DEVELOPER_PUBKEY__ === 'string' ? __NOCTA_DEVELOPER_PUBKEY__ : '', /^[0-9a-f]{64}$/)
