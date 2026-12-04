/**
 * Плавная прокрутка своей кривой. Встроенная плавная прокрутка Chromium короткая, её длительность не настраивается,
 * и текст песни рядом с медленным увеличением строки ехал рывком. Здесь путь и время задаём сами.
 */

/** Столько едет текст к новой строке: столько же длится увеличение строки в CSS. */
export const GLIDE_MS = 700

/** Мягкий разгон и мягкое торможение: без толчка в начале и без удара в конце. */
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

export interface ScrollBoxLike {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  getBoundingClientRect(): { top: number }
}

export interface ScrollItemLike {
  offsetParent: unknown
  offsetTop: number
  offsetHeight: number
  getBoundingClientRect(): { top: number }
}

/**
 * Позиция scrollTop, при которой центр строки el окажется на доле anchor высоты контейнера box.
 * Если у box нет position: relative (offsetParent !== box), offsetTop берётся относительно внешнего блока
 * и на телефоне уводит строку на сотни пикселей вверх — поэтому считаем через разницу getBoundingClientRect().
 */
export function scrollTargetFor(box: ScrollBoxLike, el: ScrollItemLike, anchor: number): number {
  const topInScroll =
    el.offsetParent === box
      ? el.offsetTop
      : box.scrollTop + (el.getBoundingClientRect().top - box.getBoundingClientRect().top)
  const raw = topInScroll - box.clientHeight * anchor + el.offsetHeight / 2
  const max = Math.max(0, box.scrollHeight - box.clientHeight)
  return Math.max(0, Math.min(raw, max))
}

/** Возвращает отмену: новая строка или ручная прокрутка обрывают движение там, где оно есть. */
export function glide(box: HTMLElement, top: number, ms = GLIDE_MS): () => void {
  const from = box.scrollTop
  const to = Math.max(0, Math.min(top, box.scrollHeight - box.clientHeight))
  const distance = to - from
  if (Math.abs(distance) < 1) return () => {}
  const start = performance.now()
  let frame = requestAnimationFrame(function step(now) {
    const t = Math.min(1, (now - start) / ms)
    box.scrollTop = from + distance * easeInOutCubic(t)
    if (t < 1) frame = requestAnimationFrame(step)
  })
  return () => cancelAnimationFrame(frame)
}
