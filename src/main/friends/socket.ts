import WebSocket from 'ws'

/**
 * nostr-tools по таймауту подключения закрывает сокет и тут же снимает свой onerror. Пакет ws на закрытие
 * неподключённого сокета отвечает событием error уже без слушателя, и это необработанное исключение
 * главного процесса: Electron показывал окно «WebSocket was closed before the connection was established».
 * Так бывает с каждым ретранслятором, который молчит, например без VPN. Постоянный пустой слушатель это гасит,
 * а свои обработчики nostr-tools работают как раньше.
 */
export class SafeWebSocket extends WebSocket {
  constructor(...args: ConstructorParameters<typeof WebSocket>) {
    super(...args)
    this.on('error', () => {})
  }
}
