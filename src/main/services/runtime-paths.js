import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { app } from 'electron'

const EXTRACTED_BIN_DIR = path.join(os.tmpdir(), 'radio-pulse', 'bin')
const extractedBinaryCache = new Map()

function getAppRoot() {
  return app.getAppPath()
}

function materializePackagedBinary(sourcePath, targetFilename) {
  if (!sourcePath) {
    return null
  }

  if (!app.isPackaged) {
    return sourcePath
  }

  if (extractedBinaryCache.has(sourcePath)) {
    return extractedBinaryCache.get(sourcePath)
  }

  const sourceBuffer = fs.readFileSync(sourcePath)
  const targetPath = path.join(EXTRACTED_BIN_DIR, targetFilename)

  fs.mkdirSync(EXTRACTED_BIN_DIR, { recursive: true })

  const shouldWrite =
    !fs.existsSync(targetPath) || fs.statSync(targetPath).size !== sourceBuffer.length

  if (shouldWrite) {
    fs.writeFileSync(targetPath, sourceBuffer)
  }

  extractedBinaryCache.set(sourcePath, targetPath)
  return targetPath
}

export {
  getAppRoot,
  materializePackagedBinary
}
