import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadExperimentSettings } from '../lib/experiment-config.js'
import { writeJson } from '../lib/util.js'

function fixture(config) {
  const root = mkdtempSync(join(tmpdir(), 'bili-audit-config-'))
  writeJson(join(root, 'experiment-runner.json'), config)
  return root
}

test('loads all configured models and supports selecting a subset', () => {
  const root = fixture({
    resultsDirectory: 'run-output',
    models: [
      {
        id: 'model-a',
        label: 'Model A',
        model: 'provider-model-a',
        baseUrl: 'https://model-a.example/v1',
        apiKeyEnv: 'MODEL_A_KEY',
      },
      {
        id: 'model-b',
        label: 'Model B',
        model: 'provider-model-b',
        baseUrl: 'https://model-b.example/v1',
        apiKeyEnv: 'MODEL_B_KEY',
        temperature: 0.2,
      },
    ],
    maxStepsPerBatch: 12,
  })
  try {
    const env = { DSH_HOME: root }
    const all = loadExperimentSettings({ root }, env)
    assert.deepEqual(all.models.map((model) => model.id), ['model-a', 'model-b'])
    assert.equal(all.resultsDirectory, join(root, 'run-output'))
    assert.equal(all.maxStepsPerBatch, 12)
    assert.equal(all.models[0].label, 'Model A')
    assert.equal(all.models[1].temperature, 0.2)

    const selected = loadExperimentSettings({ root, models: 'model-b' }, env)
    assert.deepEqual(selected.models.map((model) => model.id), ['model-b'])
    assert.equal(selected.models[0].model, 'provider-model-b')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('supports model-object aliases, CLI overrides, and legacy single-model config', () => {
  const root = fixture({
    model: 'legacy-api-model',
    baseUrl: 'https://legacy.example/v1',
    apiKeyEnv: 'LEGACY_KEY',
  })
  try {
    const env = { DSH_HOME: root }
    const legacy = loadExperimentSettings({ root }, env)
    assert.equal(legacy.models[0].id, 'legacy-api-model')
    assert.equal(legacy.models[0].model, 'legacy-api-model')
    assert.equal(legacy.resultsDirectory, join(root, 'results'))

    writeJson(join(root, 'experiment-runner.json'), {
      models: {
        mymodel: {
          model: 'provider-model',
          baseUrl: 'https://provider.example/v1',
          apiKeyEnv: 'PROVIDER_KEY',
        },
      },
    })
    const objectForm = loadExperimentSettings({ root, models: 'mymodel' }, env)
    assert.equal(objectForm.models[0].id, 'mymodel')
    assert.equal(objectForm.models[0].model, 'provider-model')

    const overridden = loadExperimentSettings({
      root,
      models: 'mymodel',
      'base-url': 'https://override.example/v1',
      'api-key-env': 'OVERRIDE_KEY',
      temperature: '0.7',
    }, env)
    assert.equal(overridden.models[0].baseUrl, 'https://override.example/v1')
    assert.equal(overridden.models[0].apiKeyEnv, 'OVERRIDE_KEY')
    assert.equal(overridden.models[0].temperature, 0.7)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rejects duplicate or unknown model ids and inline secrets', () => {
  const root = fixture({
    models: [
      { id: 'same', model: 'model-a' },
      { id: 'SAME', model: 'model-b' },
    ],
  })
  try {
    assert.throws(
      () => loadExperimentSettings({ root }, { DSH_HOME: root }),
      /重复|冲突/u,
    )
    writeJson(join(root, 'experiment-runner.json'), {
      models: [{ id: 'model-a', model: 'model-a' }],
    })
    assert.throws(
      () => loadExperimentSettings({ root, models: 'missing' }, { DSH_HOME: root }),
      /未知模型 id/u,
    )
    writeJson(join(root, 'experiment-runner.json'), {
      models: [{ id: 'model-a', model: 'model-a', apiKey: 'secret' }],
    })
    assert.throws(
      () => loadExperimentSettings({ root }, { DSH_HOME: root }),
      /禁止保存密钥/u,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

