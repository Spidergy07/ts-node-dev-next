const child = require('node:child_process')
const path = require('node:path')

const bin = path.join(__dirname, '../lib/bin')
const tmpDir = path.join(__dirname, '../.tmp')
const scriptsDir = path.join(tmpDir, 'fixture')

const running = new Set()

const killAll = () => {
  for (const ps of running) {
    if (ps.exitCode === null && ps.signalCode === null) ps.kill()
  }
  running.clear()
}

const outputTurnedOn = process.env.TSND_TEST_OUTPUT === '1'

const testPattern = (pattern, str) =>
  typeof pattern === 'string' ? str.indexOf(pattern) >= 0 : pattern.test(str)

// `cmd` is split on spaces like upstream did; pass an array when an argument
// contains a space (for example a path under a folder with a space in it).
const spawnTsNodeDev = (cmd, options = {}) => {
  const args = Array.isArray(cmd) ? cmd : cmd.split(' ')
  const ps = child.spawn(process.execPath, [bin, ...args], {
    cwd: scriptsDir,
    env: { ...process.env, ...options.env },
  })
  running.add(ps)
  ps.on('exit', () => running.delete(ps))
  let out = ''
  let err = ''

  ps.stderr.on('data', (data) => {
    if (outputTurnedOn) console.log('STDERR:', data.toString().replace(/\n$/, ''))
    err += data.toString()
  })
  ps.stdout.on('data', (data) => {
    if (outputTurnedOn) console.log('STDOUT:', data.toString().replace(/\n$/, ''))
    out += data.toString()
  })

  const waitOn = (stream, pattern) =>
    new Promise((resolve) => {
      const listener = (data) => {
        const line = data.toString()
        if (testPattern(pattern, line)) {
          stream.removeListener('data', listener)
          resolve(line)
        }
      }
      stream.on('data', listener)
    })

  return {
    ps,
    getStdout: () => out,
    getStderr: () => err,
    waitForLine: (pattern) => waitOn(ps.stdout, pattern),
    waitForErrorLine: (pattern) => waitOn(ps.stderr, pattern),
    exit: () =>
      new Promise((resolve) => {
        if (ps.exitCode !== null || ps.signalCode !== null) return resolve(ps.exitCode)
        ps.on('exit', (code) => resolve(code))
        ps.kill()
      }),
  }
}

module.exports = { spawnTsNodeDev, tmpDir, scriptsDir, killAll }
