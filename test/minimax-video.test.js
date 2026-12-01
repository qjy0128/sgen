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

function minimaxConfig(homeDir, base, extra = {}) {
  fs.mkdirSync(path.join(homeDir, '.sgen'), { recursive: true })
  fs.writeFileSync(
    path.join(homeDir, '.sgen', 'config.json'),
    JSON.stringify({ providers: { minimax: { api_keys: ['sk-mm-test'], base_url: base, ...extra } } }),
  )
}

function media(cwd) {
  const a = path.join(cwd.dir, 'a.png')
  const b = path.join(cwd.dir, 'b.png')
  const mp3 = path.join(cwd.dir, 's.mp3')
  const mp4 = path.join(cwd.dir, 'v.mp4')
  fs.writeFileSync(a, PNG_BYTES)
  fs.writeFileSync(b, PNG_BYTES)
  fs.writeFileSync(mp3, Buffer.from([0x49, 0x44, 0x33, 1]))
  fs.writeFileSync(mp4, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]))
  return { a, b, mp3, mp4 }
}

test('MiniMax H3 文生视频：content 数组 + resolution/duration/ratio，轮询至 succeeded 自动下载', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    const r = await run(
      ['video', '日落海滩航拍', '--model', 'MiniMax-H3', '--seconds', '6', '--size', '768P', '--ratio', '9:16', '--json'],
      { env: { HOME: home.dir }, cwd: cwd.dir },
    )
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    const json = JSON.parse(r.stdout)
    assert.equal(json.ok, true)
    assert.equal(json.model, 'MiniMax-H3')
    assert.equal(json.mode, 'text')
    assert.equal(json.size, '768P')
    assert.equal(json.seconds, 6)
    assert.equal(json.ratio, '9:16')
    assert.ok(json.video_id)

    assert.equal(fake.creations.length, 1)
    assert.equal(fake.creations[0].auth, 'Bearer sk-mm-test')
    const body = fake.creations[0].body
    assert.equal(body.model, 'MiniMax-H3')
    assert.equal(body.resolution, '768P')
    assert.equal(body.duration, 6, 'duration 为整数而非字符串')
    assert.equal(body.ratio, '9:16')
    assert.equal(body.aigc_watermark, false)
    assert.deepEqual(body.content, [{ type: 'text', text: '日落海滩航拍' }])
    assert.equal(body.generate_audio, undefined, '未显式传 --generate-audio 时采用服务端默认')
    assert.ok(fake.polls.length >= 2)
    assert.ok(fake.polls.every((p) => p.taskId === json.video_id))
    const files = fs.readdirSync(cwd.dir)
    assert.equal(files.length, 1)
    assert.match(files[0], /\.mp4$/)
    assert.deepEqual(fs.readFileSync(path.join(cwd.dir, files[0])), fake.mp4)
    assert.match(r.stderr, /收费模型/)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3 默认值：768P、5 秒、16:9', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t, { completeAfterPolls: 1 })
    minimaxConfig(home.dir, fake.url)
    const r = await run(['video', '一只猫', '--model', 'MiniMax-H3', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 0)
    const body = fake.creations[0].body
    assert.equal(body.resolution, '768P')
    assert.equal(body.duration, 5)
    assert.equal(body.ratio, '16:9')
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3 首尾帧：image_url 项带 role=first_frame/last_frame，比例强制 adaptive 并提示', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const { a, b } = media(cwd)
    const fake = await fakeMinimax(t, { completeAfterPolls: 1 })
    minimaxConfig(home.dir, fake.url)
    const r = await run(
      ['video', '让画面动起来', '--model', 'MiniMax-H3', '--first-frame', a, '--last-frame', b, '--ratio', '16:9', '--json'],
      { env: { HOME: home.dir }, cwd: cwd.dir },
    )
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    const body = fake.creations[0].body
    assert.equal(JSON.parse(r.stdout).mode, 'keyframe')
    assert.equal(body.ratio, 'adaptive')
    assert.equal(body.content.length, 3)
    assert.deepEqual(body.content[1], {
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${PNG_BYTES.toString('base64')}` },
      role: 'first_frame',
    })
    assert.equal(body.content[2].role, 'last_frame')
    assert.match(r.stderr, /已忽略 --ratio 16:9/)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3 参考模式：参考图/音频/视频分别带 reference_image/reference_audio/reference_video', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const { a, b, mp3, mp4 } = media(cwd)
    const fake = await fakeMinimax(t, { completeAfterPolls: 1 })
    minimaxConfig(home.dir, fake.url)
    const r = await run(
      [
        'video',
        '按 <Picture 1> 的风格',
        '--model',
        'MiniMax-H3',
        '--ref-image',
        a,
        '--ref-image',
        b,
        '--ref-audio',
        mp3,
        '--ref-video',
        mp4,
        '--generate-audio',
        'false',
        '--ratio',
        '16:9',
        '--json',
      ],
      { env: { HOME: home.dir }, cwd: cwd.dir },
    )
    assert.equal(r.code, 0, `${r.stdout}${r.stderr}`)
    const body = fake.creations[0].body
    assert.equal(JSON.parse(r.stdout).mode, 'reference')
    assert.equal(body.generate_audio, false)
    const roles = body.content.slice(1).map((item) => `${item.type}:${item.role}`)
    assert.deepEqual(roles, [
      'image_url:reference_image',
      'image_url:reference_image',
      'audio_url:reference_audio',
      'video_url:reference_video',
    ])
    assert.ok(body.content[3].audio_url.url.startsWith('data:audio/mpeg;base64,'))
    assert.ok(body.content[4].video_url.url.startsWith('data:video/mp4;base64,'))
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax-H3-Lite 参考模式必须显式 --ratio；Highspeed 无 2K 档；H3-Max 最短 5 秒', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const { a } = media(cwd)
    const fake = await fakeMinimax(t, { completeAfterPolls: 1 })
    minimaxConfig(home.dir, fake.url)

    const lite = await run(['video', '一只猫', '--model', 'MiniMax-H3-Lite', '--ref-image', a], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(lite.code, 2)
    assert.match(lite.stderr, /必须显式传 --ratio/)

    const fast = await run(['video', '一只猫', '--model', 'MiniMax-H3-Highspeed', '--size', '2K'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(fast.code, 2)
    assert.match(fast.stderr, /480P、768P/)

    const maxShort = await run(['video', '一只猫', '--model', 'MiniMax-H3-Max', '--seconds', '4'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(maxShort.code, 2)
    assert.match(maxShort.stderr, /5–15/)

    assert.equal(fake.creations.length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax H3 时长/比例/generate-audio/素材数量上限本地拦截（零创建）', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const { mp4 } = media(cwd)
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)
    for (const [args, pattern] of [
      [['--seconds', '16'], /4–15/],
      [['--seconds', '3'], /4–15/],
      [['--ratio', '16:10'], /21:9/],
      [['--ratio', 'adaptive'], /文生视频模式不支持/],
      [['--generate-audio', 'yes'], /true \/ false/],
      [['--ref-video', mp4, '--ref-video', mp4, '--ref-video', mp4, '--ref-video', mp4], /最多 3 个/],
    ]) {
      const r = await run(['video', '一只猫', '--model', 'MiniMax-H3', ...args], {
        env: { HOME: home.dir },
        cwd: cwd.dir,
      })
      assert.equal(r.code, 2, `参数 ${args} 应被拦截：${r.stdout}${r.stderr}`)
      assert.match(r.stderr, pattern)
    }
    assert.equal(fake.creations.length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('非 H3 历史视频模型（Hailuo 2.3 / 2.3-Fast / 02）本地拦截并提示改用 H3 系列', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    for (const legacy of ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-2.3-Fast', 'MiniMax-Hailuo-02']) {
      const r = await run(['video', '测试', '--model', legacy], {
        env: { HOME: home.dir },
        cwd: cwd.dir,
      })
      assert.equal(r.code, 2, `${legacy} 应被拦截：${r.stdout}${r.stderr}`)
      assert.match(r.stderr, /仅支持 MiniMax H3 系列/)
    }
    assert.equal(fake.creations.length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('--ref-video 与 --generate-audio 仅 MiniMax 支持；Agnes 模型本地拦截', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const { mp4 } = media(cwd)
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)

    const r1 = await run(['video', '一只猫', '--model', 'agnes-video-2.5-flash', '--ref-video', mp4], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r1.code, 2)
    assert.match(r1.stderr, /不支持 --ref-video/)

    const r2 = await run(['video', '一只猫', '--model', 'agnes-video-2.5-flash', '--generate-audio', 'false'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r2.code, 2)
    assert.match(r2.stderr, /不支持 --generate-audio/)

    assert.equal(fake.creations.length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax 任务失败：退出码 1，透出服务端错误原文', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t, { failWith: 'output video failed safety check' })
    minimaxConfig(home.dir, fake.url)
    const r = await run(['video', '违规内容', '--model', 'MiniMax-H3'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 1)
    assert.match(r.stderr, /safety/)
    assert.equal(fs.readdirSync(cwd.dir).length, 0)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax --no-wait + status：本机记忆模型，续等后下载', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t)
    minimaxConfig(home.dir, fake.url)
    const created = await run(['video', '城市夜景', '--model', 'MiniMax-H3-Lite', '--no-wait', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(created.code, 0)
    const task = JSON.parse(created.stdout)
    assert.ok(task.video_id.startsWith('mm-task-'))
    assert.match(task.hint, /--model MiniMax-H3-Lite/)
    assert.equal(fs.readdirSync(cwd.dir).length, 0)

    const status = await run(['status', task.video_id, '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(status.code, 0)
    assert.equal(JSON.parse(status.stdout).status, 'in_progress')

    const waited = await run(['status', task.video_id, '--wait', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(waited.code, 0, `${waited.stdout}${waited.stderr}`)
    assert.equal(JSON.parse(waited.stdout).model, 'MiniMax-H3-Lite')
    assert.ok(fake.polls.every((p) => p.taskId === task.video_id))
    assert.equal(fs.readdirSync(cwd.dir).filter((f) => f.endsWith('.mp4')).length, 1)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax 等待超时：报错含 video_id 与带 --provider 的恢复命令', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const fake = await fakeMinimax(t, { completeAfterPolls: Infinity })
    minimaxConfig(home.dir, fake.url)
    const r = await run(['video', '慢任务', '--model', 'MiniMax-H3', '--timeout', '1'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(r.code, 1)
    assert.match(r.stderr, /超时/)
    assert.match(r.stderr, /mm-task-1/)
    assert.match(r.stderr, /sgen status mm-task-1 --model MiniMax-H3 --provider minimax/)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})

test('MiniMax 双区视频：国内版 429 自动切换国际版建任务，status 自动记住国际版节点续等', async (t) => {
  const home = tmpDir('sgen-home-')
  const cwd = tmpDir('sgen-cwd-')
  try {
    const cn = await fakeMinimax(t, { keys: [], reject: { 'sk-cn': 429 } })
    const io = await fakeMinimax(t, { key: 'sk-io', completeAfterPolls: 1 })
    fs.mkdirSync(path.join(home.dir, '.sgen'), { recursive: true })
    fs.writeFileSync(
      path.join(home.dir, '.sgen', 'config.json'),
      JSON.stringify({
        providers: {
          minimaxcn: { api_keys: ['sk-cn'], base_url: cn.url },
          minimax: { api_keys: ['sk-io'], base_url: io.url },
        },
      }),
    )

    const created = await run(['video', '双区故障切换视频', '--model', 'MiniMax-H3', '--no-wait', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(created.code, 0, `${created.stdout}${created.stderr}`)
    const task = JSON.parse(created.stdout)
    assert.equal(task.provider, 'minimax')
    assert.match(task.hint, /--provider minimax/)
    assert.match(created.stderr, /自动切换至MiniMax 国际版/)
    assert.equal(cn.creations.length, 1)
    assert.equal(io.creations.length, 1)

    // status 不传 --provider 也能自动从 state.json 找回国际版节点并完成下载
    const waited = await run(['status', task.video_id, '--wait', '--json'], {
      env: { HOME: home.dir },
      cwd: cwd.dir,
    })
    assert.equal(waited.code, 0, `${waited.stdout}${waited.stderr}`)
    const done = JSON.parse(waited.stdout)
    assert.equal(done.provider, 'minimax')
    assert.equal(cn.polls.length, 0)
    assert.equal(io.polls.length, 1)
  } finally {
    home.cleanup()
    cwd.cleanup()
  }
})
