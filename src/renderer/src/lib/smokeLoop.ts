/**
 * Форма светящейся петли на главной Nebula (как дым в примере doppo): замкнутый контур, который медленно меняет
 * очертания. Радиус по углу складывается из нескольких волн с медленно плывущими фазами, плюс два бегущих
 * местных бугра: узкий выступ (как «шея» сверху в примере) и вмятина. Так форма не повторяется и не крутится
 * целиком, а именно перетекает.
 *
 * Координаты в квадрате 600×600, центр чуть ниже середины. Слой 1 это бледная вторая линия рядом с главной:
 * та же форма с отставанием по времени и чуть меньше, поэтому местами линии расходятся, как лента дыма.
 */

export const SMOKE_BOX = 600

const POINTS = 96
const CENTER_X = 300
const CENTER_Y = 306
const RADIUS_X = 182
const RADIUS_Y = 204

/** Номер волны, сила, скорость фазы (радиан в секунду) и начальная фаза. */
const WAVES: [number, number, number, number][] = [
  [2, 0.11, 0.07, 0.3],
  [3, 0.085, -0.052, 1.7],
  [4, 0.05, 0.09, 4.1],
  [5, 0.03, -0.11, 2.2],
  [7, 0.014, 0.13, 5]
]

/** Слой 1: отставание по времени (с), масштаб и сдвиг фаз. */
const ECHO = { lag: 3.2, scale: 0.92, phase: 0.45 }

/** Местный бугор на контуре: высота (доля радиуса) и ширина по углу (радианы) в форме колокола. */
function bump(angle: number, center: number, width: number, height: number): number {
  // Кратчайшая разница углов, чтобы бугор не рвался на стыке 0 и 2π.
  const d = Math.atan2(Math.sin(angle - center), Math.cos(angle - center))
  return height * Math.exp(-(d * d) / (width * width))
}

function radius(angle: number, t: number, shift: number): number {
  let r = 1
  for (const [k, amp, speed, phase] of WAVES) {
    // Сила волны тоже дышит: форма то сглаживается, то становится угловатее.
    const breathe = 0.72 + 0.28 * Math.sin(0.05 * t + k)
    r += amp * breathe * Math.sin(k * angle + phase + shift + speed * t)
  }
  // Выступ гуляет около верха, вмятина около нижнего левого края, как в примере.
  r += bump(angle, -Math.PI / 2 + 0.55 * Math.sin(0.031 * t), 0.2, 0.2 + 0.06 * Math.sin(0.043 * t))
  r += bump(angle, 2.35 + 0.7 * Math.sin(0.023 * t + 1), 0.34, -0.15)
  return r
}

const round = (n: number) => Math.round(n * 10) / 10

/** Путь SVG для момента t (секунды) и слоя (0 главная линия, 1 бледная вторая). */
export function smokeLoop(t: number, layer: 0 | 1 = 0): string {
  const time = layer ? t - ECHO.lag : t
  const scale = layer ? ECHO.scale : 1
  const shift = layer ? ECHO.phase : 0
  const points: [number, number][] = []
  for (let i = 0; i < POINTS; i++) {
    const angle = (i / POINTS) * Math.PI * 2
    const r = radius(angle, time, shift) * scale
    points.push([CENTER_X + Math.cos(angle) * RADIUS_X * r, CENTER_Y + Math.sin(angle) * RADIUS_Y * r])
  }
  // Замкнутый сплайн Катмулла-Рома, переведённый в кривые Безье: гладко и проходит через все точки.
  const at = (i: number) => points[(i + POINTS) % POINTS]
  let d = `M${round(points[0][0])} ${round(points[0][1])}`
  for (let i = 0; i < POINTS; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += `C${round(c1x)} ${round(c1y)} ${round(c2x)} ${round(c2y)} ${round(p2[0])} ${round(p2[1])}`
  }
  return `${d}Z`
}
