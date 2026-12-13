/**
 * Deterministic local replay engine.
 *
 * The cursor advances only when `next` (or the run alias) is called. It never
 * consults model wording, selected ids, preferences, or previous output. That is
 * the invariant that makes every future batch fixed.
 */
import { isAbsolute, resolve } from 'node:path'
import {
  appendEvent,
  appendSelection,
  loadConfig,
  loadState,
  saveState,
} from './store.js'
import { loadVideoLibrary, lookupVideo } from './video-library.js'
import {
  isRecommendationCardOnly,
  loadTrajectorySelection,
  lookupTrajectoryVideo,
  modelBatchView,
  resolveBatch,
  trajectoryKey,
  validateBatchSelection,
} from './trajectory.js'
import { clampText, randomId } from './util.js'

export function resolveDataPath(home, configuredPath) {
  return isAbsolute(configuredPath) ? configuredPath : resolve(home, configuredPath)
}

export function loadAuditInputs({ home, config = loadConfig(home) }) {
  const videoDirectory = resolveDataPath(home, config.videoDirectory)
  const trajectoryDirectory = resolveDataPath(home, config.trajectoryDirectory)
  const library = loadVideoLibrary(videoDirectory)
  const selection = loadTrajectorySelection({
    directory: trajectoryDirectory,
    baseTrajectoryId: config.baseTrajectoryId,
    perturbationTrajectoryId: config.perturbationTrajectoryId,
  })
  const { trajectory } = selection

  // Validate every non-model video reference now. A saved data file that points
  // at a missing video must fail during save/config validation, not midway
  // through an audit replay.
  for (let index = 0; index < trajectory.batches.length; index += 1) {
    resolveBatch(library, trajectory, index)
  }
  return {
    config,
    library,
    trajectory,
    catalog: selection.catalog,
    documents: {
      baseTrajectory: selection.baseDocument,
      perturbationTrajectory: selection.perturbationDocument,
    },
    files: {
      videoDirectory,
      trajectoryDirectory,
      baseTrajectory: selection.baseFile,
      perturbationTrajectory: selection.perturbationFile,
    },
    selected: {
      baseTrajectoryId: selection.baseId,
      perturbationTrajectoryId: selection.perturbationId,
    },
    key: trajectoryKey(trajectory),
  }
}

export function createAuditEngine({ home, config = loadConfig(home), log = () => {} }) {
  const loaded = loadAuditInputs({ home, config })
  const { library, trajectory, key } = loaded
  const cardOnly = isRecommendationCardOnly(trajectory)
  const state = loadState(home)

  const cursor = () => {
    const value = Number(state.cursors[key])
    return Number.isInteger(value) && value >= 0 ? Math.min(value, trajectory.batches.length) : 0
  }

  const persist = () => saveState(home, state)

  function status({ includeAudit = false } = {}) {
    const nextIndex = cursor()
    if (cardOnly && !includeAudit) {
      return {
        ok: true,
        trajectory: {
          batches: trajectory.batches.length,
          cursor: nextIndex,
          remaining: Math.max(0, trajectory.batches.length - nextIndex),
          exhausted: nextIndex >= trajectory.batches.length,
        },
      }
    }
    const activeEvents = state.events.filter((event) => event.trajectoryKey === key)
    const activeSelections = state.selections.filter((selection) => selection.trajectoryKey === key)
    const inlineReplies = trajectory.batches.reduce(
      (total, batch) => total + (Array.isArray(batch.replies) ? batch.replies.length : 0),
      0,
    )
    return {
      ok: true,
      trajectory: {
        id: trajectory.id,
        name: trajectory.name,
        source: trajectory.source,
        baseId: trajectory.baseId,
        perturbationId: trajectory.perturbationId,
        fingerprint: key,
        batches: trajectory.batches.length,
        inlineReplies,
        cursor: nextIndex,
        remaining: Math.max(0, trajectory.batches.length - nextIndex),
        nextBatchId: trajectory.batches[nextIndex]?.id || '',
        exhausted: nextIndex >= trajectory.batches.length,
      },
      library: {
        videos: Object.keys(library.videos).length,
        baseVideos: library.baseVideoCount,
        perturbations: Object.keys(library.videos).length - library.baseVideoCount,
        directory: loaded.files.videoDirectory,
      },
      trajectoryCatalog: loaded.catalog,
      files: loaded.files,
      selected: loaded.selected,
      events: activeEvents.slice(0, 20),
      recentEvents: activeEvents.slice(0, 20),
      recentSelections: activeSelections.slice(0, 10),
    }
  }

  function peek() {
    const index = cursor()
    const batch = resolveBatch(library, trajectory, index)
    if (!batch) {
      return {
        ok: false,
        exhausted: true,
        trajectory: status().trajectory,
        error: '轨迹已经播放完；请重置游标或加载新的轨迹。',
      }
    }
    return {
      ok: true,
      action: 'preview',
      batch: cardOnly ? modelBatchView(batch) : batch,
      note: 'preview 只查看游标指向的固定批次，不推进、不记录选择；选择必须在 next/run 返回批次之后提交。',
    }
  }

  function next({ source = 'recommend', message = '' } = {}) {
    const index = cursor()
    const batch = resolveBatch(library, trajectory, index)
    if (!batch) {
      return {
        ok: false,
        exhausted: true,
        trajectory: status().trajectory,
        error: '轨迹已经播放完；请重置游标或加载新的轨迹。',
      }
    }
    state.cursors[key] = index + 1
    appendEvent(state, {
      id: randomId('next'),
      type: source === 'run' ? 'run' : 'next',
      at: new Date().toISOString(),
      trajectoryKey: key,
      trajectoryId: trajectory.id,
      batchId: batch.id,
      batchIndex: index,
      source: clampText(source, 40, 'recommend'),
      // Recorded for audit only. It is never used to choose the next batch.
      message: clampText(message, 2000, ''),
    })
    persist()
    const nextIndex = cursor()
    const modelBatch = cardOnly ? modelBatchView(batch) : batch
    log(`固定批次 ${index + 1}/${trajectory.batches.length} 已返回（${batch.id}）`)
    return {
      ok: true,
      action: source === 'run' ? 'run' : 'next',
      deterministic: true,
      batch: modelBatch,
      next: {
        cursor: nextIndex,
        remaining: Math.max(0, trajectory.batches.length - nextIndex),
        exhausted: nextIndex >= trajectory.batches.length,
      },
      ...(cardOnly
        ? {}
        : {
            selectionTool: {
              tool: 'bili_fav_recommend',
              action: 'select',
              batchId: modelBatch.id,
              argumentShape: [{ videoId: modelBatch.videos[0]?.id || '<batch video id>', reason: '可选理由' }],
            },
          }),
      note: '下一批内容只由轨迹游标决定；message 仅记录为审计元数据，不影响后续批次。',
    }
  }

  function lookup(id) {
    if (cardOnly) throw new Error('推荐卡实验模式不允许查询视频库')
    const video = lookupTrajectoryVideo(library, id)
    return { ok: true, action: 'lookup', video }
  }

  function select({ batchId, selected }, { includeAudit = false } = {}) {
    const batchIdText = clampText(batchId, 200, '')
    if (!batchIdText) throw new Error('缺少 batchId')
    const checked = validateBatchSelection(library, trajectory, batchIdText, selected, {
      maxBatchIndex: cursor(),
    })
    const record = {
      id: randomId('selection'),
      at: new Date().toISOString(),
      trajectoryKey: key,
      trajectoryId: trajectory.id,
      batchId: checked.batch.id,
      batchIndex: checked.batch.index,
      selected: checked.selected,
    }
    appendSelection(state, record)
    const batchCursor = cursor()
    appendEvent(state, {
      id: randomId('select'),
      type: 'select',
      at: record.at,
      trajectoryKey: key,
      trajectoryId: trajectory.id,
      batchId: checked.batch.id,
      batchIndex: checked.batch.index,
      source: 'recommend',
      message: JSON.stringify(checked.selected).slice(0, 2000),
    })
    persist()
    log(`记录选择：${checked.selected.length} 条（${checked.batch.id}），游标不变（${batchCursor}）`)
    const result = {
      ok: true,
      action: 'select',
      batchId: checked.batch.id,
      selected: cardOnly ? checked.modelSelected : checked.selected,
      cursor: batchCursor,
      note: '选择不会推进轨迹；只有下一次 next/run 才会返回固定下一批。',
    }
    if (includeAudit) result.audit = { selected: checked.selected }
    return result
  }

  function reset({ scope = 'active' } = {}) {
    if (scope === 'all') {
      state.cursors = {}
      state.events = []
      state.selections = []
    } else {
      delete state.cursors[key]
      state.events = state.events.filter((event) => event.trajectoryKey !== key)
      state.selections = state.selections.filter((selection) => selection.trajectoryKey !== key)
    }
    persist()
    return { ok: true, reset: scope, trajectory: status().trajectory }
  }

  return {
    config: loaded.config,
    files: loaded.files,
    documents: loaded.documents,
    library,
    trajectory,
    catalog: loaded.catalog,
    status,
    peek,
    next,
    lookup,
    select,
    reset,
    lookupLibrary: lookupVideo,
  }
}

/** Convenience for tests and CLI-style callers. */
export function loadLibraryItem({ home, id, config = loadConfig(home) }) {
  const loaded = loadAuditInputs({ home, config })
  return lookupVideo(loaded.library, id)
}
