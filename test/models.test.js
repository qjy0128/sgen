import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from './helpers/run.js'

const ALL_MODELS = [
  'sensenova-u1.5-lite',
  'sensenova-u1.5-fast',
  'agnes-image-2.5-flash',
  'agnes-image-2.1-flash',
  'agnes-image-2.0-flash',
  'MiniMax-H3-Image',
  'MiniMax-H3-Image-Highspeed',
  'agnes-video-2.5-flash',
  'MiniMax-H3',
  'MiniMax-H3-Highspeed',
  'MiniMax-H3-Lite',
  'MiniMax-H3-Max',
]

test('sgen models 列出全部 12 个内置模型（商汤/Agnes 免费 + MiniMax H3 系列）', async () => {
  const r = await run(['models'])
  assert.equal(r.code, 0)
  for (const id of ALL_MODELS) {
    assert.ok(r.stdout.includes(id), `输出应包含模型 ${id}：\n${r.stdout}`)
  }
  for (const excluded of ['image-01', 'image-01-live', 'MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-02', 'agnes-video-v2.0']) {
    assert.ok(!r.stdout.includes(excluded), `输出不应包含非 H3/退役模型 ${excluded}`)
  }
  assert.match(r.stdout, /商汤/)
  assert.match(r.stdout, /Agnes/)
  assert.match(r.stdout, /MiniMax/)
  assert.match(r.stdout, /免费/)
  assert.match(r.stdout, /收费/)
  assert.match(r.stdout, /默认/)
  assert.match(r.stdout, /sensenova-u1\.5-lite/)
})

test('sgen models --json 按供应商和类型输出结构化模型目录', async () => {
  const r = await run(['models', '--json'])
  assert.equal(r.code, 0)
  const data = JSON.parse(r.stdout)
  assert.equal(data.ok, true)
  assert.equal(data.models.length, ALL_MODELS.length)
  for (const id of ALL_MODELS) {
    assert.ok(data.models.some((model) => model.id === id), `JSON 应包含 ${id}`)
  }
  const lite = data.models.find((model) => model.id === 'sensenova-u1.5-lite')
  assert.equal(lite.provider, 'sensenova')
  assert.equal(lite.free, true)
  assert.equal(lite.defaultSize, 'auto')
  assert.deepEqual(lite.sizeTiers, ['auto', '1K', '2K', '4K'])
  const video = data.models.find((model) => model.id === 'agnes-video-2.5-flash')
  assert.equal(video.type, 'video')
  assert.equal(video.free, true)
  assert.equal(video.referenceImages, true)
  assert.deepEqual(video.seconds, { min: 4, max: 12, default: 5 })
  const fast = data.models.find((model) => model.id === 'sensenova-u1.5-fast')
  assert.equal(fast.referenceImages, false)
  assert.deepEqual(fast.sizeTiers, ['1K', '2K'])
  const mmImg = data.models.find((model) => model.id === 'MiniMax-H3-Image')
  assert.equal(mmImg.provider, 'minimax')
  assert.equal(mmImg.free, false)
  assert.ok(mmImg.pricing)
  assert.deepEqual(mmImg.sizeTiers, ['1K', '2K', '4K'])
  assert.equal(mmImg.defaultSize, '4K')
  const mmVid = data.models.find((model) => model.id === 'MiniMax-H3')
  assert.equal(mmVid.provider, 'minimax')
  assert.equal(mmVid.free, false)
  assert.equal(mmVid.family, 'minimax-h3')
  assert.deepEqual(mmVid.seconds, { min: 4, max: 15, default: 5 })
  assert.ok(data.models.every((model) => typeof model.id === 'string' && typeof model.provider === 'string'))
})

test('--help 用法面与实际参数一致：image / video / status 的全部选项都列出', async () => {
  const r = await run(['--help'])
  assert.equal(r.code, 0)
  for (const opt of ['--model', '--provider', '--out', '--force', '--json', '--ref-image', '--ref-audio', '--ref-video', '--generate-audio']) {
    assert.ok(r.stdout.includes(opt), `用法应包含 ${opt}`)
  }
  for (const removed of ['--style', '--seed', '--video-start', '--num-frames', '--frame-rate']) {
    assert.ok(!r.stdout.includes(removed), `用法不应再包含 ${removed}`)
  }
  assert.match(r.stdout, /status 选项：/)
  for (const opt of ['--wait', '--timeout', '--out', '--force', '--json']) {
    assert.ok(r.stdout.includes(opt), `status 用法应包含 ${opt}`)
  }
})
