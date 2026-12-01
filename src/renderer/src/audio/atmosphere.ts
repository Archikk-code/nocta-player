/**
 * Процедурный микшер атмосферных звуков (Дождь, Хруст винила, Камин, Ночной прибой) на Web Audio API.
 * Не требует ни одного аудиофайла и работает 100% офлайн на ПК и телефоне; при нулевых ползунках
 * останавливает все узлы и не тратит CPU.
 */

export type AtmosphereLayer = 'rain' | 'vinyl' | 'fire' | 'ocean'

function createPinkBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.96900 * b2 + w * 0.1538520
      b3 = 0.86650 * b3 + w * 0.3104856
      b4 = 0.55000 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.0168980
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.06
      b6 = w * 0.115926
    }
  }
  return buf
}

function createVinylBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch)
    let last = 0
    for (let i = 0; i < len; i++) {
      const hiss = (Math.random() * 2 - 1) * 0.018
      last = last * 0.85 + hiss * 0.15
      let pop = 0
      const r = Math.random()
      if (r < 0.00055) pop = (Math.random() * 2 - 1) * 0.55
      else if (r < 0.0022) pop = (Math.random() * 2 - 1) * 0.16
      out[i] = Math.max(-1, Math.min(1, last + pop))
    }
  }
  return buf
}

function createFireBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch)
    let brown = 0
    for (let i = 0; i < len; i++) {
      brown = (brown + (Math.random() * 2 - 1) * 0.05) / 1.02
      let ember = 0
      if (Math.random() < 0.00045) ember = (Math.random() * 2 - 1) * 0.65
      out[i] = Math.max(-1, Math.min(1, brown * 0.6 + ember))
    }
  }
  return buf
}

export class AtmosphereEngine {
  private readonly gains: Record<AtmosphereLayer, GainNode>
  private readonly levels: Record<AtmosphereLayer, number> = { rain: 0, vinyl: 0, fire: 0, ocean: 0 }
  private running = false
  private sources: AudioScheduledSourceNode[] = []
  private pinkBuf: AudioBuffer | null = null
  private vinylBuf: AudioBuffer | null = null
  private fireBuf: AudioBuffer | null = null

  constructor(
    private readonly ctx: AudioContext,
    private readonly destination: AudioNode,
    private readonly onActive?: (active: boolean) => void
  ) {
    this.gains = {
      rain: ctx.createGain(),
      vinyl: ctx.createGain(),
      fire: ctx.createGain(),
      ocean: ctx.createGain()
    }
    for (const g of Object.values(this.gains)) {
      g.gain.value = 0
      g.connect(this.destination)
    }
  }

  private ensureRunning(): void {
    if (this.running) return
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    this.pinkBuf ??= createPinkBuffer(this.ctx, 6)
    this.vinylBuf ??= createVinylBuffer(this.ctx, 5)
    this.fireBuf ??= createFireBuffer(this.ctx, 6)

    // 1. Дождь за окном: тёплый полосовой розовый шум
    const rainSrc = this.ctx.createBufferSource()
    rainSrc.buffer = this.pinkBuf
    rainSrc.loop = true
    const rainHp = this.ctx.createBiquadFilter()
    rainHp.type = 'highpass'
    rainHp.frequency.value = 340
    const rainLp = this.ctx.createBiquadFilter()
    rainLp.type = 'lowpass'
    rainLp.frequency.value = 3600
    rainSrc.connect(rainHp).connect(rainLp).connect(this.gains.rain)

    // 2. Хруст винила: мягкий аналоговый верх
    const vinylSrc = this.ctx.createBufferSource()
    vinylSrc.buffer = this.vinylBuf
    vinylSrc.loop = true
    const vinylHp = this.ctx.createBiquadFilter()
    vinylHp.type = 'highpass'
    vinylHp.frequency.value = 1400
    vinylSrc.connect(vinylHp).connect(this.gains.vinyl)

    // 3. Камин: тёплый гул пламени и редкие угольки
    const fireSrc = this.ctx.createBufferSource()
    fireSrc.buffer = this.fireBuf
    fireSrc.loop = true
    const fireLp = this.ctx.createBiquadFilter()
    fireLp.type = 'lowpass'
    fireLp.frequency.value = 2600
    fireSrc.connect(fireLp).connect(this.gains.fire)

    // 4. Ночной прибой: медленная дышащая волна LFO по частоте среза
    const oceanSrc = this.ctx.createBufferSource()
    oceanSrc.buffer = this.pinkBuf
    oceanSrc.loop = true
    const oceanLp = this.ctx.createBiquadFilter()
    oceanLp.type = 'lowpass'
    oceanLp.frequency.value = 520
    const oceanLfo = this.ctx.createOscillator()
    oceanLfo.type = 'sine'
    oceanLfo.frequency.value = 0.11
    const oceanDepth = this.ctx.createGain()
    oceanDepth.gain.value = 320
    oceanLfo.connect(oceanDepth).connect(oceanLp.frequency)
    oceanSrc.connect(oceanLp).connect(this.gains.ocean)

    this.sources = [rainSrc, vinylSrc, fireSrc, oceanSrc, oceanLfo]
    for (const s of this.sources) s.start()
    this.running = true
    this.onActive?.(true)
  }

  private stopIfSilent(): void {
    const anyOn = Object.values(this.levels).some((v) => v > 0.005)
    if (anyOn || !this.running) return
    for (const s of this.sources) {
      try {
        s.stop()
        s.disconnect()
      } catch {
        // уже остановлен
      }
    }
    this.sources = []
    this.running = false
    this.onActive?.(false)
  }

  setLayer(layer: AtmosphereLayer, value: number): void {
    const v = Math.max(0, Math.min(1, value))
    this.levels[layer] = v
    if (v > 0.005) this.ensureRunning()
    // Мягкая квадратичная шкала громкости, чтобы атмосфера аккуратно ложилась под музыку, а не заглушала её.
    const gain = layer === 'vinyl' ? v * v * 0.48 : layer === 'fire' ? v * v * 0.55 : v * v * 0.42
    this.gains[layer].gain.setTargetAtTime(gain, this.ctx.currentTime, 0.12)
    if (v <= 0.005) window.setTimeout(() => this.stopIfSilent(), 400)
  }
}
