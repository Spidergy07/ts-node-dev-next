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

  // Lines after a match in the same chunk stay visible to the next wait,
  // until the next chunk arrives.
  const rest = new Map()
  for (const stream of [ps.stdout, ps.stderr]) {
    stream.on('data', () => rest.delete(stream))
  }

  const matchEnd = (pattern, text) => {
    if (typeof pattern === 'string') {
      const i = text.indexOf(pattern)
      return i < 0 ? -1 : i + pattern.length
    }
    const m = new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(text)
    return m ? m.index + m[0].length : -1
  }

  const waitOn = (stream, pattern) =>
    new Promise((resolve) => {
      const tryText = (text) => {
        const end = matchEnd(pattern, text)
        if (end < 0) return false
        rest.set(stream, text.slice(end))
        resolve(text)
        return true
      }
      if (tryText(rest.get(stream) || '')) return
      const listener = (data) => {
        if (tryText(data.toString())) stream.removeListener('data', listener)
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
