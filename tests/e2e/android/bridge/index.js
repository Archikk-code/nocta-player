// Поддельный модуль bridge из nodejs-mobile: канал идёт через WebSocket к странице проверки.
const { WebSocketServer } = require(require.resolve('ws', { paths: [process.cwd()] }))
const handlers = new Map()
const backlog = []
let socket = null
const wss = new WebSocketServer({ host: '127.0.0.1', port: Number(process.env.BRIDGE_PORT || 17999) })
wss.on('connection', (ws) => {
  socket = ws
  ws.send(JSON.stringify({ eventName: '__ready', args: [] }))
  for (const m of backlog.splice(0)) ws.send(m)
  ws.on('message', (raw) => {
    const { eventName, args } = JSON.parse(String(raw))
    for (const cb of handlers.get(eventName) || []) cb(...args)
  })
})
module.exports = {
  app: { datadir: () => process.env.BRIDGE_DATA },
  channel: {
    on: (event, cb) => handlers.set(event, [...(handlers.get(event) || []), cb]),
    post: (eventName, ...args) => {
      const m = JSON.stringify({ eventName, args })
      if (socket && socket.readyState === 1) socket.send(m)
      else backlog.push(m)
    }
  }
}
