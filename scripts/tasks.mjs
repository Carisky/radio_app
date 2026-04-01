import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(scriptDir, '..')
const staleMainServiceOutputs = [
  'audio-player.js',
  'config-store.js',
  'equalizer-presets.js',
  'radio-api.js',
  'runtime-paths.js'
]

function runNodeScript(scriptPath, args = []) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE

    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: rootDir,
      env,
      stdio: 'inherit',
      windowsHide: true
    })

    child.on('error', reject)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve()
        return
      }

      reject(
        new Error(
          signal
            ? `${path.basename(scriptPath)} exited with signal ${signal}`
            : `${path.basename(scriptPath)} exited with code ${code}`
        )
      )
    })
  })
}

async function runTypecheck() {
  await runNodeScript(path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc'), [
    '--noEmit',
    '-p',
    'tsconfig.node.json',
    '--composite',
    'false'
  ])
  await runNodeScript(path.join(rootDir, 'node_modules', 'vue-tsc', 'bin', 'vue-tsc.js'), [
    '--noEmit',
    '-p',
    'tsconfig.web.json',
    '--composite',
    'false'
  ])
}

async function cleanupLegacyMainServiceOutputs() {
  await Promise.all(
    staleMainServiceOutputs.map((filename) =>
      rm(path.join(rootDir, 'out', 'main', filename), { force: true })
    )
  )
}

async function runBuild() {
  await cleanupLegacyMainServiceOutputs()
  await runTypecheck()
  await runNodeScript(path.join(rootDir, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['build'])
}

async function runPackage(args) {
  await runBuild()
  await runNodeScript(path.join(rootDir, 'node_modules', 'electron-builder', 'cli.js'), args)
}

async function runDev() {
  await cleanupLegacyMainServiceOutputs()
  await runNodeScript(path.join(rootDir, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['dev'])
}

async function runPreview() {
  await cleanupLegacyMainServiceOutputs()
  await runNodeScript(path.join(rootDir, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['preview'])
}

const [task, ...args] = process.argv.slice(2)

switch (task) {
  case 'typecheck':
    await runTypecheck()
    break
  case 'build':
    await runBuild()
    break
  case 'dev':
    await runDev()
    break
  case 'preview':
    await runPreview()
    break
  case 'package':
    await runPackage(args)
    break
  default:
    throw new Error(`Unknown task: ${task ?? '(missing)'}`)
}
