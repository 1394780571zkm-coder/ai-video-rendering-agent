"use strict";

const OPERATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const KIND_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
const MAX_SCOPE_ID_LENGTH = 160;

function normalizeScopeId(value, label) {
  if (typeof value !== "string") {
    throw new TypeError(`${label} must be a string`);
  }
  const normalized = value.trim();
  if (!normalized) {
    throw new TypeError(`${label} must not be empty`);
  }
  if (normalized !== value) {
    throw new TypeError(`${label} must not contain leading or trailing whitespace`);
  }
  if (normalized.length > MAX_SCOPE_ID_LENGTH) {
    throw new TypeError(`${label} must be at most ${MAX_SCOPE_ID_LENGTH} characters`);
  }
  if (/[\u0000-\u001f\u007f/\\]/u.test(normalized)) {
    throw new TypeError(`${label} contains an unsafe character`);
  }
  return normalized;
}

function normalizeOperationId(value) {
  if (typeof value !== "string" || !OPERATION_ID_PATTERN.test(value)) {
    throw new TypeError(
      "operationId must be 8-128 ASCII characters and use only letters, numbers, dot, underscore, colon, or hyphen",
    );
  }
  return value;
}

function normalizeKind(value) {
  const normalized = value === undefined ? "unit_mutation" : value;
  if (typeof normalized !== "string" || !KIND_PATTERN.test(normalized)) {
    throw new TypeError("kind must be a lowercase identifier using letters, numbers, underscore, or hyphen");
  }
  return normalized;
}

function normalizeUnitIdentity({ projectId, unitId } = {}) {
  return {
    projectId: normalizeScopeId(projectId, "projectId"),
    unitId: normalizeScopeId(unitId, "unitId"),
  };
}

function unitMutationKey(identity) {
  const { projectId, unitId } = normalizeUnitIdentity(identity);
  return `${projectId}/${unitId}`;
}

function publicLease(lease) {
  return Object.freeze({
    key: lease.key,
    projectId: lease.projectId,
    unitId: lease.unitId,
    operationId: lease.operationId,
    kind: lease.kind,
    acquiredAt: lease.acquiredAt,
    sequence: lease.sequence,
  });
}

function publicConflict(lease) {
  return Object.freeze({
    code: "unit_busy",
    key: lease.key,
    projectId: lease.projectId,
    unitId: lease.unitId,
    activeOperationId: lease.operationId,
    activeKind: lease.kind,
    acquiredAt: lease.acquiredAt,
    sequence: lease.sequence,
  });
}

/**
 * Coordinates write-capable Unit operations inside one process.
 *
 * A lease has no timer by design: expiry while the underlying task is still
 * alive would permit two writers to mutate the same Unit. Callers must always
 * release in a finally block, using the same unique operationId that acquired
 * the lease.
 */
class UnitMutationCoordinator {
  constructor({ now = () => new Date().toISOString() } = {}) {
    if (typeof now !== "function") {
      throw new TypeError("now must be a function");
    }
    this._now = now;
    this._leases = new Map();
    this._retiredOperationIdsByKey = new Map();
    this._sequence = 0;
  }

  tryAcquire({ projectId, unitId, operationId, kind } = {}) {
    const identity = normalizeUnitIdentity({ projectId, unitId });
    const normalizedOperationId = normalizeOperationId(operationId);
    const normalizedKind = normalizeKind(kind);
    const key = unitMutationKey(identity);
    const active = this._leases.get(key);
    if (active) {
      return Object.freeze({ acquired: false, conflict: publicConflict(active) });
    }

    const retired = this._retiredOperationIdsByKey.get(key);
    if (retired?.has(normalizedOperationId)) {
      throw new Error(`operationId has already been used for ${key}; create a fresh operationId`);
    }

    const lease = Object.freeze({
      key,
      ...identity,
      operationId: normalizedOperationId,
      kind: normalizedKind,
      acquiredAt: String(this._now()),
      sequence: ++this._sequence,
    });
    this._leases.set(key, lease);
    return Object.freeze({ acquired: true, lease: publicLease(lease) });
  }

  release({ projectId, unitId, operationId } = {}) {
    const identity = normalizeUnitIdentity({ projectId, unitId });
    const normalizedOperationId = normalizeOperationId(operationId);
    const key = unitMutationKey(identity);
    const active = this._leases.get(key);
    if (!active) {
      return Object.freeze({ released: false, reason: "not_held" });
    }
    if (active.operationId !== normalizedOperationId) {
      return Object.freeze({
        released: false,
        reason: "operation_mismatch",
        conflict: publicConflict(active),
      });
    }

    this._leases.delete(key);
    let retired = this._retiredOperationIdsByKey.get(key);
    if (!retired) {
      retired = new Set();
      this._retiredOperationIdsByKey.set(key, retired);
    }
    retired.add(normalizedOperationId);
    return Object.freeze({ released: true, lease: publicLease(active) });
  }

  has(identity) {
    return this._leases.has(unitMutationKey(identity));
  }

  hasAny() {
    return this._leases.size > 0;
  }

  hasProject(projectId) {
    const normalizedProjectId = normalizeScopeId(projectId, "projectId");
    for (const lease of this._leases.values()) {
      if (lease.projectId === normalizedProjectId) return true;
    }
    return false;
  }

  snapshot() {
    const leases = Array.from(this._leases.values(), publicLease);
    leases.sort((left, right) => left.sequence - right.sequence);
    return Object.freeze(leases);
  }
}

module.exports = {
  UnitMutationCoordinator,
  normalizeOperationId,
  unitMutationKey,
};
