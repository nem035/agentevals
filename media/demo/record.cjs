// Records scenes.html into demo.mp4 and demo.gif, one exact frame at a time.
//
//   npm i --no-save playwright-core   (uses your installed Google Chrome)
//   node media/demo/record.cjs
//
// Each frame calls the page's seek(t), so the video never depends on how fast
// the machine is. Needs ffmpeg on PATH.
const { chromium } = require('playwright-core')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const FPS = 30
const here = __dirname
const out = path.join(here, '..')
const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'agentevals-demo-'))

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  await page.addInitScript(() => { window.RECORDING = true })
  await page.goto('file://' + path.join(here, 'scenes.html'))
  await page.evaluate(() => document.fonts.ready)
  const duration = await page.evaluate(() => window.DURATION)
  const count = Math.round(duration * FPS)
  for (let i = 0; i < count; i++) {
    await page.evaluate((t) => window.seek(t), i / FPS)
    await page.screenshot({ path: path.join(frames, String(i).padStart(5, '0') + '.png') })
    if (i % 300 === 0) console.log(`frame ${i} of ${count}`)
  }
  await browser.close()

  const input = ['-y', '-framerate', String(FPS), '-i', path.join(frames, '%05d.png')]
  execFileSync('ffmpeg', [...input, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', path.join(out, 'demo.mp4')], { stdio: 'inherit' })
  // The GIF is smaller and slower-framed so it stays light enough for a README.
  execFileSync('ffmpeg', [...input, '-vf', 'fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none', path.join(out, 'demo.gif')], { stdio: 'inherit' })
  fs.rmSync(frames, { recursive: true })
})()
