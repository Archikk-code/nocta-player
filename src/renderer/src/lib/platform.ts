import { SOURCE_META, type SourceId } from '../../../shared/types'

const platform = window.nocta.platform

/** Телефон (Android или iPhone): нет окна, трея и Discord, а экран узкий и сенсорный. */
export const MOBILE = platform === 'android' || platform === 'ios'
/** «на этом компьютере» в подписях: на телефоне то же самое называется иначе. */
export const ON_THIS_DEVICE = MOBILE ? 'на этом телефоне' : 'на этом компьютере'
/** iPhone: музыку из памяти телефона по пути к папке не открыть, системной кнопки «Назад» нет. */
export const IOS = platform === 'ios'
/** Linux: нет автозапуска из настроек, пути с прямым слэшем. */
export const LINUX = platform === 'linux'

/** Пояснение к источнику: «Мои файлы» на телефоне лежат не на компьютере. */
export const sourceNote = (id: SourceId): string => (id === 'local' && MOBILE ? 'Файлы на телефоне' : SOURCE_META[id].note)
