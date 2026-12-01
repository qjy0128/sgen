import path from 'node:path'
import { configuredDefaultModel, resolveProviderTargets } from './config.js'
import { generateImage as sensenovaGenerate } from './sensenova.js'
import { generateImage as agnesGenerate } from './agnes.js'
import { generateH3Image } from './minimax.js'
import { prepareOutPath, downloadTo } from './save.js'
import { usageErr } from './errors.js'
import {
  MODELS,
  renderModels,
  findModel,
  resolveModelId,
  unsupportedModelReason,
  DEFAULT_IMAGE_MODEL,
  providerForModelId,
  PROVIDERS,
  assertCatalog,
} from './catalog.js'
import { validateImageParams, validateH3ImageParams } from './validate.js'
import { imageToDataUri } from './media.js'
import { callWithProviderFailover } from './keys.js'
import { configCmd } from './config-cmd.js'
import { videoCmd, statusCmd } from './video-cmd.js'
import { parseArgs } from './args.js'
import { startUpdateCheck, notifyUpdate } from './update.js'

const USAGE = `用法：sgen <命令> [参数]

命令：
  image <提示词> [选项]        生成图片（默认商汤 sensenova-u1.5-lite）
  video <提示词> [选项]        生成视频（默认 Agnes agnes-video-2.5-flash，自动等待出片）
  status <video_id> [选项]     查询/续等/下载视频任务
  models [--json]              查看全部内置模型与能力限制；--json 输出结构化目录
  config init|set|list|test    管理配置与 Key（首次用 init；set 示例：sgen config set agnes.region china，
                               MiniMax 分国内版 minimaxcn 与国际版 minimax，全部可设项运行 sgen config 查看）

image 选项：
  --model <名称>     指定模型（sgen models 查看可选值；收费模型会先提示再生成）
  --provider <节点>  显式指定通道（MiniMax 可选 minimaxcn 国内版 / minimax 国际版，不传按 minimax_order 优先级）
  --size <尺寸>      图片尺寸：档位（2K、4K）或精确像素（1024x1024），按模型限制校验
  --ratio <比例>     宽高比（仅部分模型支持，见 sgen models）
  --image <路径>     参考图（可重复传多张，做图生图/多图合成）
  --out <路径>       输出文件或目录（默认当前目录自动命名）
  --force            允许覆盖已存在的 --out 文件
  --json             以 JSON 输出结果

video 选项：
  --model <名称>     指定模型（sgen models 查看可选值；收费模型会先提示再生成）
  --provider <节点>  显式指定通道（MiniMax 可选 minimaxcn 国内版 / minimax 国际版，不传按 minimax_order 优先级）
  --seconds <秒>     时长（默认模型 4–12 秒，默认 5；MiniMax H3 支持 4–15 秒，H3-Max 5–15 秒）
  --size <档位>      分辨率档位（默认模型仅 720P；MiniMax H3 支持 480P/768P/2K）
  --ratio <比例>     宽高比（各模型可选值见 sgen models；图生视频由首帧图决定，可省略）
  --first-frame <路径> 首帧图（配 --last-frame 即首尾帧模式）
  --last-frame <路径>  尾帧图
  --ref-image <路径> 参考图（张数上限按模型，可重复）
  --ref-audio <路径> 参考音频（可重复）
  --ref-video <路径> 参考视频（仅 MiniMax H3 支持，≤3 个；可重复）
  --generate-audio <bool> 是否生成音频（仅 MiniMax H3：true/false，默认 true）
  --no-wait          提交后立即返回 video_id，稍后用 sgen status 取片
  --timeout <秒>     等待上限（默认 600）
  --out <路径>       输出文件或目录（默认当前目录自动命名）
  --force            允许覆盖已存在的 --out 文件
  --json             以 JSON 输出结果

status 选项：
  --model <名称>     任务所用模型（本机自动记忆；状态丢失时再填写）
  --provider <节点>  任务所用通道（MiniMax 本机自动记忆 minimaxcn/minimax；状态丢失时再填写）
  --wait             任务未完成时继续等待直至出片
  --timeout <秒>     等待上限（默认 600）
  --out <路径>       输出文件或目录（默认当前目录自动命名）
  --force            允许覆盖已存在的 --out 文件
  --json             以 JSON 输出结果

提示：--model / --size / --ratio 的可选值各模型不同，运行 sgen models 查看；
     填错会在本地直接报错并列出该模型支持的全部取值（不浪费 API 调用）。
     内置模型中商汤 / Agnes 当前免费；MiniMax 仅支持 H3 系列（收费，按量计费或走 M Plan 订阅额度）。`

// 收费模型调用前的提醒：只写 stderr，不影响 --json 的 stdout 契约
function warnIfPaid(model, rec) {
  if (rec && !rec.free) {
    console.error(`⚠ ${model} 是收费模型：${rec.pricing}。本次调用将产生费用（或扣减 M Plan 额度）。`)
  }
}

// H3-Image 支持 png/jpeg/webp 输出：按 --out 扩展名自动匹配，默认 png
function h3OutputFormat(out) {
  if (!out) return 'png'
  const ext = path.extname(out).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg'
  if (ext === '.webp') return 'webp'
  return 'png'
}

async function imageCmd(argv) {
  const args = parseArgs(argv, {
    flags: ['model', 'provider', 'size', 'ratio', 'out'],
    booleans: ['json', 'force'],
    multi: ['image'],
  })
  const prompt = args.positionals[0]
  if (!prompt) throw usageErr(`缺少 <提示词>\n${USAGE}`)
  if (args.positionals.length > 1) {
    throw usageErr(`多余参数：${args.positionals.slice(1).join(' ')}（包含空格的提示词请用引号包住）`)
  }

  const requestedModel = args.values.model ?? configuredDefaultModel('image') ?? DEFAULT_IMAGE_MODEL
  const { id: modelId, deprecatedFrom } = resolveModelId(requestedModel)
  if (deprecatedFrom) {
    console.error(`⚠ ${deprecatedFrom} 已被平台改名为 ${modelId}，已自动改用新名。`)
  }
  const unsupported = unsupportedModelReason(modelId)
  if (unsupported) throw usageErr(unsupported)

  const rec = findModel(modelId)
  let size = args.values.size
  // MiniMax H3-Image：档位走 area，精确像素走 size
  let h3 = null

  if (rec) {
    if (rec.type !== 'image') throw usageErr(`${modelId} 是视频模型，请使用 sgen video`)
    if (rec.api === 'minimax-h3') {
      h3 = validateH3ImageParams(rec, { size, ratio: args.values.ratio })
    } else {
      const v = validateImageParams(rec, { size, ratio: args.values.ratio })
      size = v.size
    }
  } else if (args.values.ratio !== undefined) {
    throw usageErr(`未知模型 ${modelId} 无法校验 --ratio，请去掉该参数，或用 sgen models 查看内置模型`)
  }

  const modelProvider = rec ? rec.provider : providerForModelId(modelId)
  if (!rec) console.error(`⚠ ${modelId} 不在内置模型目录中，无法判断是否收费，请先到平台确认价格。`)
  warnIfPaid(modelId, rec)

  if (rec && args.values.image && !rec.input.referenceImages) {
    throw usageErr(`${modelId} 不支持图生图（--image）。sgen models 可查看各模型能力`)
  }
  if (rec?.input?.maxReferenceImages && args.values.image?.length > rec.input.maxReferenceImages) {
    throw usageErr(`--image 最多 ${rec.input.maxReferenceImages} 张（当前 ${args.values.image.length} 张）`)
  }
  const images = args.values.image?.map(imageToDataUri)

  const force = Boolean(args.values.force)
  const outPath = prepareOutPath(args.values.out, 'png', { force })
  const targets = resolveProviderTargets(modelProvider, args.values.provider)

  const startedAt = Date.now()
  const model = modelId
  const firstLabel = modelProvider === 'minimax' ? `，${PROVIDERS[targets[0].providerId].label}` : ''
  console.error(`正在生成图片（${model}${firstLabel}）…`)
  const { url, providerId } = await callWithProviderFailover({
    targets,
    fn: async ({ providerId: pid, cfg, apiKey }) => {
      let generatedUrl
      if (pid === 'agnes') {
        generatedUrl = await agnesGenerate({
          baseUrl: cfg.base_url,
          apiKey,
          prompt,
          model,
          size,
          ratio: rec?.provider === 'agnes' ? args.values.ratio : undefined,
          images,
        })
      } else if (pid === 'minimaxcn' || pid === 'minimax') {
        generatedUrl = await generateH3Image({
          baseUrl: cfg.base_url,
          apiKey,
          model,
          prompt,
          size: h3 ? h3.size : size,
          area: h3?.area,
          ratio: h3?.ratio,
          images,
          outputFormat: h3OutputFormat(args.values.out),
        })
      } else {
        generatedUrl = await sensenovaGenerate({ baseUrl: cfg.base_url, apiKey, prompt, model, size, images })
      }
      return { url: generatedUrl, providerId: pid }
    },
  })
  const file = await downloadTo(url, outPath, { force, expectedKind: 'image' })
  const elapsedMs = Date.now() - startedAt

  if (args.values.json) {
    console.log(
      JSON.stringify({
        ok: true,
        model,
        provider: providerId,
        size: size ?? null,
        ratio: args.values.ratio ?? null,
        file,
        elapsed_ms: elapsedMs,
      }),
    )
  } else {
    console.log(file)
  }
  return 0
}

function modelsCmd(argv) {
  const args = parseArgs(argv, { booleans: ['json'] })
  if (args.positionals.length) throw usageErr(`models 不接受位置参数：${args.positionals.join(' ')}`)
  if (args.values.json) {
    console.log(
      JSON.stringify({
        ok: true,
        models: MODELS.map((model) => ({
          id: model.id,
          provider: model.provider,
          type: model.type,
          free: model.free,
          pricing: model.pricing ?? null,
          sync: model.sync,
          isDefault: model.isDefault === true,
          sizeTiers: [...new Set([...(model.size?.tiers ?? []), ...Object.keys(model.size?.kTiers ?? {})])],
          defaultSize: model.size?.default ?? '',
          customSize: Boolean(model.size?.wxh),
          ratios: Array.isArray(model.ratios) ? [...model.ratios] : [],
          maxReferenceImages:
            model.type === 'image'
              ? (model.input?.maxReferenceImages ?? (model.input.referenceImages ? null : 0))
              : (model.request?.media?.maxRefImages ?? 0),
          referenceImages:
            model.type === 'image'
              ? model.input.referenceImages === true
              : model.request?.modes.includes('reference') && (model.request?.media?.maxRefImages ?? 0) > 0,
          seconds: model.limits?.seconds ? { ...model.limits.seconds } : null,
          family: model.request?.family ?? null,
        })),
      }),
    )
  } else {
    console.log(renderModels())
  }
  return 0
}

async function runCommand(argv) {
  const [cmd, ...rest] = argv
  try {
    assertCatalog()
    if (!cmd || cmd === '-h' || cmd === '--help') {
      console.log(USAGE)
      return 0
    }
    if (cmd === 'image') return await imageCmd(rest)
    if (cmd === 'video') return await videoCmd(rest)
    if (cmd === 'status') return await statusCmd(rest)
    if (cmd === 'models') return modelsCmd(rest)
    if (cmd === 'config') return await configCmd(rest)
    throw usageErr(`未知命令：${cmd}\n${USAGE}`)
  } catch (err) {
    const code = err.kind === 'usage' ? 2 : 1
    if (argv.includes('--json')) {
      console.log(
        JSON.stringify({
          ok: false,
          error: {
            kind: err.kind ?? 'internal',
            message: err.message || String(err),
            ...(err.status ? { status: err.status } : {}),
            ...(err.uncertain ? { uncertain: true } : {}),
          },
          exit_code: code,
        }),
      )
    } else {
      console.error(err.message || String(err))
    }
    return code
  }
}

export async function main(argv) {
  startUpdateCheck()
  try {
    return await runCommand(argv)
  } finally {
    notifyUpdate()
  }
}
