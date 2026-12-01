import assert from 'node:assert/strict'
import { test } from 'node:test'
import { elevatedLauncher, REMOVE_COMMAND, serviceExists } from '../src/main/legacyAccess.ts'

test('служба определяется по коду состояния на любом языке Windows', () => {
  assert.equal(serviceExists('SERVICE_NAME: NoctaAccess\r\n        TYPE               : 10  WIN32_OWN_PROCESS\r\n        STATE              : 1  STOPPED\r\n'), true)
  assert.equal(serviceExists('Имя_службы: NoctaAccess\r\n        Состояние          : 4  RUNNING\r\n'), true)
  assert.equal(serviceExists('[SC] EnumQueryServicesStatus:OpenService: ошибка 1060:\r\n\r\nУказанная служба не установлена.'), false)
  assert.equal(serviceExists(''), false)
})

test('команда удаления: только своя служба и своя папка, текст в ASCII', () => {
  assert.match(REMOVE_COMMAND, /sc\.exe delete 'NoctaAccess'/)
  assert.match(REMOVE_COMMAND, /Join-Path \$env:ProgramFiles 'Nocta Access'/)
  // Драйвер общий с чужим zapret: удаляется, только если winws больше не запущен.
  assert.match(REMOVE_COMMAND, /if \(-not \(Get-Process winws\)\) \{[^}]*delete WinDivert/)
  assert.equal(/[^\x00-\x7f]/.test(REMOVE_COMMAND), false)
})

test('запрос прав: скрипт целиком в аргументе, файла на диске нет', () => {
  const shell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  const launcher = elevatedLauncher(REMOVE_COMMAND, shell)
  assert.match(launcher, /Start-Process -FilePath 'C:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe' -Verb RunAs/)
  assert.equal(/-File\b/.test(launcher), false)
  const encoded = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(launcher)?.[1]
  assert.ok(encoded)
  assert.equal(Buffer.from(encoded, 'base64').toString('utf16le'), REMOVE_COMMAND)
})

test('запрос прав: кавычка в пути к PowerShell не ломает команду', () => {
  const launcher = elevatedLauncher('exit 0', "C:\\O'Brien\\powershell.exe")
  assert.match(launcher, /-FilePath 'C:\\O''Brien\\powershell\.exe'/)
})
