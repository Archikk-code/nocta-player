/**
 * Светлый вариант цвета обложки для фона светлых тем. Оттенок сохраняется, яркость ставится одна для всех
 * пикселей, насыщенность усиливается до края sRGB. Поэтому фон окрашен как обложка, но не темнеет даже от
 * чёрной обложки, и тёмный текст поверх него читается так же, как в тёмной теме.
 * Без импортов: функция проверяется тестами в Node.
 */

export type Rgb3 = [number, number, number]

/** Яркость OKLab: относительная яркость около 0,73, текст --text-3 на таком фоне сохраняет контраст около 4:1. */
export const PASTEL_LIGHTNESS = 0.9
/** Размытая обложка теряет насыщенность, в тёмной теме это возмещает saturate(1.5). */
const CHROMA_BOOST = 1.6
/** Предел насыщенности: у жёлтого и зелёного охват при такой яркости широкий, без предела фон стал бы неоновым. */
const MAX_CHROMA = 0.085

const toLinear = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

function toOklab([r8, g8, b8]: Rgb3): Rgb3 {
  const r = toLinear(r8)
  const g = toLinear(g8)
  const b = toLinear(b8)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

/** Линейный sRGB, может выйти за 0..1: так видно, что цвет вне охвата. */
function oklabToLinear([L, a, b]: Rgb3): Rgb3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ]
}

const inGamut = (rgb: Rgb3) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4)

export function pastel(rgb: Rgb3, lightness = PASTEL_LIGHTNESS): Rgb3 {
  const [, a, b] = toOklab(rgb)
  const chroma = Math.hypot(a, b)
  const hue = Math.atan2(b, a)
  const at = (c: number): Rgb3 => oklabToLinear([lightness, c * Math.cos(hue), c * Math.sin(hue)])
  // Самая большая насыщенность, которая ещё помещается в sRGB при этой яркости.
  let lo = 0
  let hi = Math.min(chroma * CHROMA_BOOST, MAX_CHROMA)
  if (!inGamut(at(hi))) {
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2
      if (inGamut(at(mid))) lo = mid
      else hi = mid
    }
    hi = lo
  }
  return at(hi).map((v) => Math.round(fromLinear(Math.min(1, Math.max(0, v))))) as Rgb3
}

/** Относительная яркость по WCAG: по ней считается контраст текста с фоном. */
export function relativeLuminance([r, g, b]: Rgb3): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}
