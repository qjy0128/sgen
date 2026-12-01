import { startServer, readBody } from './server.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const MP4_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 1, 2, 3, 4])

// 模拟 MiniMax H3 假服务器（国内 minimaxcn 与国际 minimax 同协议，域名由 base_url 决定）：
//   POST /v1/images/generations、/v1/images/edits   H3-Image（OpenAI 风格）
//   POST /v2/video_generation                        H3 视频任务；GET /v2/query/video_generation/{id} 轮询
//   GET  /v2/query/video_generation?page_num=...     config test 连通性探针
export async function fakeMinimax(
  t,
  {
    key = 'sk-mm-test',
    keys,
    reject = {},
    completeAfterPolls = 2,
    failWith = null,
    perImageError = null,
  } = {},
) {
  const accepted = keys ?? (key ? [key] : ['sk-mm-test'])
  const images = []
  const creations = []
  const polls = []
  const tasks = new Map()
  let n = 0

  const { server, url } = await startServer(async (req, res) => {
    const presented = req.headers.authorization?.replace(/^Bearer /, '')

    const rejectWith = () => {
      const hit = reject[presented]
      if (!hit) return false
      const status = typeof hit === 'number' ? hit : hit.status
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify(
          hit.body ?? { error: { message: `rejected ${presented} with ${status}`, type: 'rate_limit_error' } },
        ),
      )
      return true
    }

    if (req.method === 'POST' && (req.url === '/v1/images/generations' || req.url === '/v1/images/edits')) {
      const body = await readBody(req)
      images.push({ auth: req.headers.authorization, body, path: req.url })
      if (rejectWith()) return
      if (!accepted.includes(presented)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'invalid api key', type: 'authorized_error' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      if (perImageError) {
        res.end(JSON.stringify({ created: 1, data: [{ error: perImageError }], usage: { generated_images: 0 } }))
        return
      }
      res.end(
        JSON.stringify({
          created: 1,
          data: [{ url: `${url}/img.png`, size: body.size ?? '2048x1152', revised_prompt: body.prompt }],
          output_format: body.output_format ?? 'jpeg',
          usage: { generated_images: 1, total_tokens: 100 },
        }),
      )
      return
    }

    if (req.method === 'POST' && req.url === '/v2/video_generation') {
      const body = await readBody(req)
      creations.push({ auth: req.headers.authorization, body })
      if (rejectWith()) return
      if (!accepted.includes(presented)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({ type: 'error', error: { type: 'authorized_error', message: 'auth failure', http_code: '401' } }),
        )
        return
      }
      n += 1
      const taskId = `mm-task-${n}`
      tasks.set(taskId, { polls: 0, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ task_id: taskId }))
      return
    }

    // config test 探针：GET /v2/query/video_generation?page_num=1&page_size=1
    if (req.method === 'GET' && /^\/v2\/query\/video_generation(?:\?|$)/.test(req.url)) {
      if (!accepted.includes(presented)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({ type: 'error', error: { type: 'authorized_error', message: 'login fail (1004)', http_code: '401' } }),
        )
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ items: [], total: 0 }))
      return
    }

    const query = req.method === 'GET' && /^\/v2\/query\/video_generation\/(.+)$/.exec(req.url)
    if (query) {
      const taskId = decodeURIComponent(query[1])
      polls.push({ taskId, auth: req.headers.authorization })
      if (!accepted.includes(presented)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({ type: 'error', error: { type: 'authorized_error', message: 'auth failure', http_code: '401' } }),
        )
        return
      }
      const task = tasks.get(taskId)
      if (!task) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({ type: 'error', error: { type: 'bad_request_error', message: 'invalid task_id', http_code: '400' } }),
        )
        return
      }
      task.polls += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      const base = {
        id: taskId,
        model: task.body.model,
        created_at: 1,
        updated_at: 2,
        resolution: task.body.resolution,
        duration: task.body.duration,
        ratio: task.body.ratio,
      }
      if (failWith) {
        res.end(JSON.stringify({ task: { ...base, status: 'failed', error: { code: '1027', message: failWith } } }))
        return
      }
      if (task.polls >= completeAfterPolls) {
        res.end(
          JSON.stringify({
            task: {
              ...base,
              status: 'succeeded',
              content: { url: `${url}/clip.mp4` },
              usage: { total_seconds: task.body.duration, output_seconds: task.body.duration },
            },
          }),
        )
      } else {
        res.end(JSON.stringify({ task: { ...base, status: task.polls === 1 ? 'queued' : 'running' } }))
      }
      return
    }

    if (req.url === '/img.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(PNG_BYTES)
      return
    }
    if (req.url === '/clip.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4' })
      res.end(MP4_BYTES)
      return
    }
    res.writeHead(404)
    res.end()
  })
  t.after(() => server.close())
  return { url, images, creations, polls, png: PNG_BYTES, mp4: MP4_BYTES }
}
