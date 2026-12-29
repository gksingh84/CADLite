import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const targetDir = resolve('public/workers')
const fontsDir = resolve('public/cad-data/fonts')
mkdirSync(targetDir, { recursive: true })
mkdirSync(fontsDir, { recursive: true })

const files = [
  {
    src: 'node_modules/@mlightcad/cad-simple-viewer/dist/mtext-renderer-worker.js',
    dest: resolve(targetDir, 'mtext-renderer-worker.js')
  },
  {
    src: 'node_modules/@mlightcad/libredwg-converter/dist/libredwg-parser-worker.js',
    dest: resolve(targetDir, 'libredwg-parser-worker.js')
  },
  {
    src: 'node_modules/@mlightcad/libredwg-converter/dist/libredwg-web.wasm',
    dest: resolve(targetDir, 'libredwg-web.wasm')
  },
  {
    src: 'node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf',
    dest: resolve(fontsDir, 'DejaVuSans.ttf')
  },
  {
    src: 'node_modules/dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf',
    dest: resolve(fontsDir, 'DejaVuSansMono.ttf')
  }
]

for (const item of files) {
  const srcPath = resolve(item.src)
  if (!existsSync(srcPath)) {
    throw new Error(`Missing required local asset: ${srcPath}`)
  }
  copyFileSync(srcPath, item.dest)
  const sizeKb = (statSync(item.dest).size / 1024).toFixed(1)
  console.log(`Copied ${item.dest.split(/[\\/]/).pop()} (${sizeKb} KB)`)
}
