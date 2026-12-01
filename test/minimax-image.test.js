import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { run } from './helpers/run.js'
import { fakeMinimax } from './helpers/fake-minimax.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

function tmpDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

function writeConfig(homeDir, providers, extra = {}) {
  fs.mkdirSync(path.join(homeDir, '.sgen'), { recursive: true })
  fs.writeFileSync(path.join(homeDir, '.sgen', 'config.json'), JSON.stringify({ providers, ...extra }))
}

function minimaxConfig(homeDir, base, extra = {}) {
  writeConfig(homeDir, { minimax: { api_keys: ['sk-mm-test'], base_url: base, ...extra } })
}

test('MiniMax H3-Image 文生图：档位映射为 area，ratio 映射为 aspect_ratio，不传 size，默认 png 无水印', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    const r = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image', '--size', '2K', '--ratio', '16:9', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    const json = JSON.parse(r.stdout)
    assert.equal(json.model, 'MiniMax-H3-Image')

    assert.equal(fake.images.length, 1)
    assert.equal(fake.images[0].auth, 'Bearer sk-mm-test')
    assert.equal(fake.images[0].path, '/v1/images/generations')
    const body = fake.images[0].body
    assert.equal(body.model, 'MiniMax-H3-Image')
    assert.equal(body.prompt, '一只猫')
    assert.equal(body.area, '2K')
    assert.equal(body.aspect_ratio, '16:9')
    assert.equal(body.size, undefined, '档位写法不应再传 size（与 area 互斥）')
    assert.equal(body.output_format, 'png')
    assert.equal(body.response_format, 'url')
    assert.equal(body.aigc_watermark, false)
    const files = fs.readdirSync(cwd.dir)
    assert.equal(files.length, 1)
    assert.match(files[0], /\.png$/)
    assert.deepEqual(fs.readFileSync(path.join(cwd.dir, files[0])), PNG_BYTES)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3-Image 默认 4K、--size auto 等效默认、精确像素走 size 且按 --out 扩展名匹配 output_format', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    const dflt = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(dflt.code, 0)
    assert.equal(fake.images[0].body.area, '4K')

    const autoSize = await run(
      ['image', '一只猫', '--model', 'MiniMax-H3-Image', '--size', 'auto', '--ratio', '16:9', '--out', 'pic.jpg', '--json'],
      { env: { HOME: home.dir }, cwd: cwd.dir },
    )
    assert.equal(autoSize.code, 0, `${autoSize.stdout}${autoSize.stderr}`)
    assert.equal(fake.images[1].body.area, '4K')
    assert.equal(fake.images[1].body.aspect_ratio, '16:9')
    assert.equal(fake.images[1].body.output_format, 'jpeg')

    const exact = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image', '--size', '2048x1152', '--out', 'pic.webp', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(exact.code, 0)
    assert.equal(fake.images[2].body.size, '2048x1152')
    assert.equal(fake.images[2].body.area, undefined)
    assert.equal(fake.images[2].body.aspect_ratio, undefined)
    assert.equal(fake.images[2].body.output_format, 'webp')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3-Image 图生图：--image → /v1/images/edits，images 为 {image_url} 对象数组', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const a = path.join(cwd.dir, 'a.png')
    const b = path.join(cwd.dir, 'b.jpg')
    fs.writeFileSync(a, PNG_BYTES)
    fs.writeFileSync(b, PNG_BYTES)
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    const r = await run(
      ['image', '把两张图合成', '--model', 'MiniMax-H3-Image-Highspeed', '--image', a, '--image', b, '--size', '1K'],
      { env: { HOME: home.dir }, cwd: cwd.dir },
    )
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    assert.equal(fake.images[0].path, '/v1/images/edits')
    assert.equal(fake.images[0].body.model, 'MiniMax-H3-Image-Highspeed')
    assert.equal(fake.images[0].body.images.length, 2)
    assert.deepEqual(fake.images[0].body.images[0], { image_url: `data:image/png;base64,${PNG_BYTES.toString('base64')}` })
    assert.deepEqual(fake.images[0].body.images[1], { image_url: `data:image/jpeg;base64,${PNG_BYTES.toString('base64')}` })
    assert.equal(fake.images[0].body.area, '1K')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('收费模型调用前在 stderr 明确提示计费口径；stdout 的 JSON 契约不受影响', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)
    const r = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 0)
    assert.match(r.stderr, /收费模型/)
    assert.match(r.stderr, /M Plan/)
    assert.equal(JSON.parse(r.stdout).ok, true, 'stdout 仅含 JSON')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('H3-Image 参数本地拦截：3K、精确像素+ratio、面积过小、比例超限、X/Y>300（零请求）', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    for (const [args, pattern] of [
      [['--size', '3K'], /1K、2K、4K/],
      [['--size', '2048x1152', '--ratio', '16:9'], /不能再传 --ratio/],
      [['--size', '400x400'], /面积须在/],
      [['--size', '8000x100'], /宽高比不能超过 3:1/],
      [['--ratio', '1:5'], /1:3 到 3:1/],
      [['--ratio', '400:400'], /1–300/],
      [['--ratio', 'wide'], /X:Y/],
    ]) {
      const r = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image', ...args], {
        env: { HOME: home.dir },
        cwd: cwd.dir,
      })
      assert.equal(r.code, 2, `参数 ${args} 应被拦截：${r.stdout}${r.stderr}`)
      assert.match(r.stderr, pattern)
    }
    assert.equal(fake.images.length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('非 H3 历史图片模型（image-01 / image-01-live）本地拦截并提示改用 H3 系列', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)
    for (const legacy of ['image-01', 'image-01-live']) {
      const r = await run(['image', '一只猫', '--model', legacy], { env: { HOME: home.dir }, cwd: cwd.dir })
      assert.equal(r.code, 2)
      assert.match(r.stderr, /仅支持 MiniMax H3 系列/)
    }
    assert.equal(fake.images.length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('未知 MiniMax 图片模型透传走现代 /v1/images/generations 端点', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)
    const r = await run(['image', '未来模型', '--model', 'MiniMax-H4-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    assert.match(r.stderr, /无法判断是否收费/)
    assert.equal(fake.images.length, 1)
    assert.equal(fake.images[0].body.model, 'MiniMax-H4-Image')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('HTTP 402 余额不足：退出码 1，提示充值/套餐，单通道不换 Key 重试', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t, {
      keys: [],
      reject: {
        'sk-a': { status: 402, body: { error: { type: 'insufficient_balance_error', message: 'insufficient balance (1008)' } } },
        'sk-b': { status: 402, body: { error: { type: 'insufficient_balance_error', message: 'insufficient balance (1008)' } } },
      },
    })
    writeConfig(home.dir, { minimax: { api_keys: ['sk-a', 'sk-b'], base_url: fake.url } })

    const r = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 1)
    const json = JSON.parse(r.stdout)
    assert.equal(json.ok, false)
    assert.equal(json.error.status, 402)
    assert.match(json.error.message, /充值|M Plan/)
    assert.equal(fake.images.length, 1)
    assert.equal(fake.images[0].auth, 'Bearer sk-a')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('H3-Image HTTP 200 但单张失败（data[0].error）：退出码 1，透出错误码', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t, { perImageError: { code: 1027, message: 'output image failed safety check' } })
    minimaxConfig(home.dir, fake.url)
    const r = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 1)
    assert.match(r.stderr, /1027/)
    assert.match(r.stderr, /safety/)
    assert.equal(fs.readdirSync(cwd.dir).length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('config test 同时独立探测 minimaxcn 与 minimax：各报各的鉴权结果', async (t) => {
  const home = tmpDir('sgen-home-')
  try {
    const cn = await fakeMinimax(t, { keys: ['sk-cn-good'] })
    const io = await fakeMinimax(t, { keys: ['sk-io-good'] })
    writeConfig(home.dir, {
      minimaxcn: { api_keys: ['sk-cn-good', 'sk-cn-bad'], base_url: cn.url },
      minimax: { api_keys: ['sk-io-good'], base_url: io.url },
    })

    const r = await run(['config', 'test', '--json'], { env: { HOME: home.dir } })
    assert.equal(r.code, 1)
    const json = JSON.parse(r.stdout)
    assert.equal(json.ok, false)
    const cnRes = json.results.filter((x) => x.provider === 'minimaxcn')
    const ioRes = json.results.filter((x) => x.provider === 'minimax')
    assert.equal(cnRes.length, 2)
    assert.equal(cnRes[0].status, 'ok')
    assert.equal(cnRes[1].status, 'auth_failed')
    assert.equal(ioRes.length, 1)
    assert.equal(ioRes[0].status, 'ok')
  } finally {
    home.cleanup()
  }
})

test('缺 MiniMax Key：退出码 2，同时提示 minimaxcn / minimax 配置与两个环境变量', async () => {
  const home = tmpDir('sgen-home-')
  try {
    const r = await run(['image', '一只猫', '--model', 'MiniMax-H3-Image'], { env: { HOME: home.dir } })
    assert.equal(r.code, 2)
    assert.match(r.stderr, /MINIMAXCN_API_KEY/)
    assert.match(r.stderr, /MINIMAX_API_KEY/)
    assert.match(r.stderr, /minimaxcn\.api_keys/)
    assert.match(r.stderr, /minimax\.api_keys/)
  } finally {
    home.cleanup()
  }
})

test('环境变量 MINIMAXCN_API_KEY（国内）与 MINIMAX_API_KEY（国际）分别兜底生效', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const cn = await fakeMinimax(t, { key: 'sk-cn-env' })
    const io = await fakeMinimax(t, { key: 'sk-io-env' })
    writeConfig(home.dir, {
      minimaxcn: { base_url: cn.url },
      minimax: { base_url: io.url },
    })

    const rCn = await run(['image', '国内图', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir, MINIMAXCN_API_KEY: 'sk-cn-env' },
      cwd: cwd.dir,
    })
    assert.equal(rCn.code, 0, `${rCn.stdout}${rCn.stderr}`)
    assert.equal(JSON.parse(rCn.stdout).provider, 'minimaxcn')
    assert.equal(cn.images[0].auth, 'Bearer sk-cn-env')

    const rIo = await run(['image', '国际图', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir, MINIMAX_API_KEY: 'sk-io-env' },
      cwd: cwd.dir,
    })
    assert.equal(rIo.code, 0, `${rIo.stdout}${rIo.stderr}`)
    assert.equal(JSON.parse(rIo.stdout).provider, 'minimax')
    assert.equal(io.images[0].auth, 'Bearer sk-io-env')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('minimaxcn 与 minimax 默认地址独立，minimax_order 可配置优先级或锁定单区；minimax.region 被拒绝并提示新写法', async () => {
  const home = tmpDir('sgen-home-')
  try {
    const dflt = JSON.parse((await run(['config', 'list', '--json'], { env: { HOME: home.dir } })).stdout)
    assert.equal(dflt.providers.minimaxcn.base_url, 'https://api.minimax.cn')
    assert.equal(dflt.providers.minimax.base_url, 'https://api.minimax.io')
    assert.deepEqual(dflt.minimax_order, ['minimaxcn', 'minimax'])

    const setOrder = await run(['config', 'set', 'minimax_order', 'minimax,minimaxcn'], { env: { HOME: home.dir } })
    assert.equal(setOrder.code, 0)
    const after = JSON.parse((await run(['config', 'list', '--json'], { env: { HOME: home.dir } })).stdout)
    assert.deepEqual(after.minimax_order, ['minimax', 'minimaxcn'])

    const onlyCn = await run(['config', 'set', 'minimax_order', 'minimaxcn'], { env: { HOME: home.dir } })
    assert.equal(onlyCn.code, 0)
    assert.deepEqual(JSON.parse((await run(['config', 'list', '--json'], { env: { HOME: home.dir } })).stdout).minimax_order, ['minimaxcn'])

    const reset = await run(['config', 'set', 'minimax_order', ''], { env: { HOME: home.dir } })
    assert.equal(reset.code, 0)
    assert.deepEqual(JSON.parse((await run(['config', 'list', '--json'], { env: { HOME: home.dir } })).stdout).minimax_order, ['minimaxcn', 'minimax'])

    const oldRegion = await run(['config', 'set', 'minimax.region', 'china'], { env: { HOME: home.dir } })
    assert.equal(oldRegion.code, 2)
    assert.match(oldRegion.stderr, /minimaxcn/)
    assert.match(oldRegion.stderr, /minimax_order/)

    const dupOrder = await run(['config', 'set', 'minimax_order', 'minimaxcn,minimaxcn'], { env: { HOME: home.dir } })
    assert.equal(dupOrder.code, 2)
    assert.match(dupOrder.stderr, /重复/)

    const badOrder = await run(['config', 'set', 'minimax_order', 'sensenova'], { env: { HOME: home.dir } })
    assert.equal(badOrder.code, 2)
    assert.match(badOrder.stderr, /无效/)

    const badUrl = await run(['config', 'set', 'minimaxcn.base_url', 'ftp://x'], { env: { HOME: home.dir } })
    assert.equal(badUrl.code, 2)
    assert.match(badUrl.stderr, /http/)
  } finally {
    home.cleanup()
  }
})

test('同时配置 minimaxcn 与 minimax：默认国内优先、支持反转优先级、--provider 单次指定与冲突拦截', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const cn = await fakeMinimax(t, { key: 'sk-cn' })
    const io = await fakeMinimax(t, { key: 'sk-io' })
    writeConfig(home.dir, {
      minimaxcn: { api_keys: ['sk-cn'], base_url: cn.url },
      minimax: { api_keys: ['sk-io'], base_url: io.url },
    })

    const r1 = await run(['image', '默认优先国内', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r1.code, 0, `${r1.stdout}${r1.stderr}`)
    assert.equal(JSON.parse(r1.stdout).provider, 'minimaxcn')
    assert.equal(cn.images.length, 1)
    assert.equal(io.images.length, 0)

    const r2 = await run(['image', '强制国际', '--model', 'MiniMax-H3-Image', '--provider', 'minimax', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r2.code, 0, `${r2.stdout}${r2.stderr}`)
    assert.equal(JSON.parse(r2.stdout).provider, 'minimax')
    assert.equal(io.images.length, 1)

    await run(['config', 'set', 'minimax_order', 'minimax,minimaxcn'], { env: { HOME: home.dir } })
    const r3 = await run(['image', '国际优先', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r3.code, 0)
    assert.equal(JSON.parse(r3.stdout).provider, 'minimax')
    assert.equal(io.images.length, 2)

    const mismatch = await run(['image', '冲突', '--model', 'sensenova-u1.5-lite', '--provider', 'minimaxcn'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(mismatch.code, 2)
    assert.match(mismatch.stderr, /不能配合 --provider/)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('双区故障切换：国内版返回 402 余额不足时自动切换国际版；锁定单区 minimaxcn 时不切换', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const cn = await fakeMinimax(t, {
      keys: [],
      reject: { 'sk-cn': { status: 402, body: { error: { message: 'insufficient balance (1008)' } } } },
    })
    const io = await fakeMinimax(t, { key: 'sk-io' })
    writeConfig(home.dir, {
      minimaxcn: { api_keys: ['sk-cn'], base_url: cn.url },
      minimax: { api_keys: ['sk-io'], base_url: io.url },
    })

    const r = await run(['image', '切换测试', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    assert.equal(JSON.parse(r.stdout).provider, 'minimax')
    assert.match(r.stderr, /自动切换至MiniMax 国际版/)
    assert.equal(cn.images.length, 1)
    assert.equal(io.images.length, 1)

    await run(['config', 'set', 'minimax_order', 'minimaxcn'], { env: { HOME: home.dir } })
    const pinned = await run(['image', '锁定国内', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(pinned.code, 1)
    assert.equal(JSON.parse(pinned.stdout).error.status, 402)
    assert.equal(io.images.length, 1, '锁定单区时不得请求国际版')

    await run(['config', 'set', 'minimax_order', 'minimaxcn,minimax'], { env: { HOME: home.dir } })
    const explicit = await run(['image', '指定国内', '--model', 'MiniMax-H3-Image', '--provider', 'minimaxcn', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(explicit.code, 1)
    assert.equal(io.images.length, 1, '显式 --provider 时不得故障切换到其他地区')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('双区网络中断安全规则：国内版连接被掐断时绝不自动切换国际版（避免重复扣费）', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const io = await fakeMinimax(t, { key: 'sk-io' })
    writeConfig(home.dir, {
      minimaxcn: { api_keys: ['sk-cn'], base_url: 'http://127.0.0.1:9' },
      minimax: { api_keys: ['sk-io'], base_url: io.url },
    })

    const r = await run(['image', '断连测试', '--model', 'MiniMax-H3-Image', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 1)
    assert.equal(JSON.parse(r.stdout).error.uncertain, true)
    assert.equal(io.images.length, 0, '网络不确定的生成请求绝不能自动切到另一地区重发')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3 模型允许设为默认模型并提示计费；非 H3 历史模型禁止设为默认', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    const setImg = await run(['config', 'set', 'default_image_model', 'MiniMax-H3-Image'], { env: { HOME: home.dir } })
    assert.equal(setImg.code, 0, setImg.stderr)
    assert.match(setImg.stderr, /收费模型/)

    const setVid = await run(['config', 'set', 'default_video_model', 'MiniMax-H3'], { env: { HOME: home.dir } })
    assert.equal(setVid.code, 0, setVid.stderr)
    assert.match(setVid.stderr, /收费模型/)

    // 不传 --model 时走刚设的 MiniMax-H3-Image 默认模型
    const gen = await run(['image', '走默认 H3', '--json'], { env: { HOME: home.dir }, cwd: cwd.dir })
    assert.equal(gen.code, 0, `${gen.stdout}${gen.stderr}`)
    assert.equal(JSON.parse(gen.stdout).model, 'MiniMax-H3-Image')

    // 历史模型不能设为默认
    const badImg = await run(['config', 'set', 'default_image_model', 'image-01'], { env: { HOME: home.dir } })
    assert.equal(badImg.code, 2)
    assert.match(badImg.stderr, /仅支持 MiniMax H3 系列/)

    const badVid = await run(['config', 'set', 'default_video_model', 'MiniMax-Hailuo-2.3'], { env: { HOME: home.dir } })
    assert.equal(badVid.code, 2)
    assert.match(badVid.stderr, /仅支持 MiniMax H3 系列/)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})
