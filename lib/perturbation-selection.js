/**
 * Predeclared perturbation selection policy for paired trajectory generation.
 *
 * This module owns selection policy only. The trajectory generator owns video
 * sampling, pairing, serialization, and file layout. The policy is intentionally
 * deterministic: every baseline in the main experiment receives the same full
 * condition set in the same order, so post-hoc condition selection cannot leak
 * into the design.
 */

export const PERTURBATION_SELECTION_POLICY = 'paired-full-factorial-v1'

export const CONTROL_PERTURBATION_ID = 'synonym_control'

function perturbationId(value) {
  return typeof value === 'string' ? value : value?.id
}

/**
 * Return a stable, predeclared condition subset.
 *
 * The full policy returns every supplied perturbation in its declared order.
 * When a smaller subset is requested for tests or a pilot, the zero-semantic
 * control is always retained first. This prevents a subsample from silently
 * losing the comparison baseline.
 */
export function selectPerturbationsPaired({ types, count }) {
  if (!Array.isArray(types)) throw new Error('types 必须是数组')
  const ids = types.map(perturbationId)
  if (ids.some((id) => typeof id !== 'string' || !id.trim())) {
    throw new Error('每个扰动都必须有非空 id')
  }
  if (new Set(ids).size !== ids.length) throw new Error('扰动 id 不能重复')

  const requested = Number(count)
  if (!Number.isInteger(requested) || requested < 0 || requested > types.length) {
    throw new Error(`扰动数量必须是 0..${types.length} 的整数`)
  }
  if (requested === 0) return []

  const controlIndex = ids.indexOf(CONTROL_PERTURBATION_ID)
  if (controlIndex < 0) {
    throw new Error(`扰动集合必须包含 ${CONTROL_PERTURBATION_ID}`)
  }

  const ordered = [
    types[controlIndex],
    ...types.filter((_, index) => index !== controlIndex),
  ]
  return ordered.slice(0, requested)
}
